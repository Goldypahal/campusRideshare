import argparse
import hashlib
import json
import os
import pickle
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from sklearn.ensemble import (
    IsolationForest,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, roc_auc_score

try:
    import xgboost as xgb
    HAS_XGBOOST = True
except ImportError:
    HAS_XGBOOST = False

MODEL_DIR = os.path.join(os.path.dirname(__file__), "models")
os.makedirs(MODEL_DIR, exist_ok=True)


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def generate_synthetic_ride_data(n_samples=3000):
    np.random.seed(42)
    route_overlap = np.random.uniform(10, 100, n_samples)
    departure_diff = np.clip(np.random.exponential(scale=20, size=n_samples), 0, 120)
    pickup_dev = np.random.uniform(0.1, 5.0, n_samples)
    dest_dev = np.random.uniform(0.1, 5.0, n_samples)
    driver_rating = np.random.uniform(3.5, 5.0, n_samples)
    driver_trust = np.random.uniform(60, 100, n_samples)
    cancellation_rate = np.random.beta(a=1, b=9, size=n_samples)
    gender_match = np.random.choice([0, 1], p=[0.3, 0.7], size=n_samples)

    utility = (
        0.04 * route_overlap
        - 0.03 * departure_diff
        - 0.4 * pickup_dev
        - 0.4 * dest_dev
        + 0.5 * driver_rating
        + 0.02 * driver_trust
        - 3.0 * cancellation_rate
        + 0.8 * gender_match
        - 2.0
    )
    prob = 1 / (1 + np.exp(-utility))
    accepted = (np.random.uniform(0, 1, n_samples) < prob).astype(int)

    return pd.DataFrame({
        "route_overlap_pct": route_overlap,
        "departure_diff_mins": departure_diff,
        "pickup_dev_km": pickup_dev,
        "dest_dev_km": dest_dev,
        "driver_rating": driver_rating,
        "driver_trust_score": driver_trust,
        "cancellation_rate": cancellation_rate,
        "gender_pref_match": gender_match,
        "accepted": accepted,
    })


def generate_synthetic_eta_data(n_samples=2000):
    np.random.seed(101)
    distance_km = np.random.uniform(1.0, 45.0, n_samples)
    hour = np.random.randint(0, 24, n_samples)
    day_of_week = np.random.randint(0, 7, n_samples)
    traffic_factor = np.where(((hour >= 8) & (hour <= 10)) | ((hour >= 17) & (hour <= 19)), 1.6, 1.0)
    duration_mins = np.maximum((distance_km * 2.0) * traffic_factor + np.random.normal(0, 2.5, n_samples), 3.0)
    return pd.DataFrame({
        "distance_km": distance_km,
        "hour": hour,
        "day_of_week": day_of_week,
        "traffic_factor": traffic_factor,
        "duration_mins": duration_mins,
    })


def generate_synthetic_demand_data(n_samples=2500):
    np.random.seed(202)
    hour = np.random.randint(0, 24, n_samples)
    day_of_week = np.random.randint(0, 7, n_samples)
    is_hub = np.random.choice([0, 1], p=[0.6, 0.4], size=n_samples)
    is_academic_session = np.random.choice([0, 1], p=[0.2, 0.8], size=n_samples)
    weather_rain = np.random.choice([0, 1], p=[0.85, 0.15], size=n_samples)

    demand = 18.0 + 18.0 * is_hub + 12.0 * is_academic_session + 8.0 * weather_rain
    demand += np.where((day_of_week == 4) & (hour >= 16) & (hour <= 20), 42.0, 0.0)
    demand += np.where((day_of_week == 0) & (hour >= 7) & (hour <= 10), 35.0, 0.0)
    demand += np.where((hour >= 11) & (hour <= 15), 14.0, 0.0)
    demand += np.random.normal(0, 5.0, n_samples)
    demand = np.clip(demand, 5.0, 100.0)

    return pd.DataFrame({
        "hour": hour,
        "day_of_week": day_of_week,
        "is_hub": is_hub,
        "is_academic_session": is_academic_session,
        "weather_rain": weather_rain,
        "demand_index": demand,
    })


def generate_synthetic_trust_data(n_samples=1500):
    """Behavioral-only synthetic records (never includes demographic/protected features)."""
    np.random.seed(303)
    total_req = np.random.randint(1, 50, n_samples)
    cancel_ratio = np.random.beta(a=1.2, b=8.0, size=n_samples)
    unique_drivers = np.random.randint(1, 20, n_samples)
    user_rating = np.clip(np.random.normal(4.6, 0.4, n_samples), 1.5, 5.0)
    account_age_days = np.random.randint(1, 720, n_samples)
    return pd.DataFrame({
        "total_requests": total_req,
        "cancel_ratio": cancel_ratio,
        "unique_drivers_contacted": unique_drivers,
        "user_rating": user_rating,
        "account_age_days": account_age_days,
    })


def calculate_ndcg_at_k(y_true, y_score, k=5):
    order = np.argsort(y_score)[::-1][:k]
    gains = 2 ** y_true[order] - 1
    discounts = np.log2(np.arange(2, k + 2))
    dcg = np.sum(gains / discounts)
    ideal_order = np.argsort(y_true)[::-1][:k]
    idcg = np.sum((2 ** y_true[ideal_order] - 1) / discounts)
    return float(dcg / idcg) if idcg > 0 else 0.0


def train_and_evaluate(dataset_path: str | None = None):
    if dataset_path and os.path.exists(dataset_path):
        ride_df = pd.read_csv(dataset_path)
        dataset_label = f"csv:{os.path.basename(dataset_path)}"
    else:
        ride_df = generate_synthetic_ride_data()
        dataset_label = "synthetic_development_data"

    match_features = [
        "route_overlap_pct",
        "departure_diff_mins",
        "pickup_dev_km",
        "dest_dev_km",
        "driver_rating",
        "driver_trust_score",
        "cancellation_rate",
        "gender_pref_match",
    ]
    X = ride_df[match_features].values
    y = ride_df["accepted"].values
    split = int(len(ride_df) * 0.8)
    X_train, X_test = X[:split], X[split:]
    y_train, y_test = y[:split], y[split:]

    lr = LogisticRegression(max_iter=1000, random_state=42)
    lr.fit(X_train, y_train)
    rf = RandomForestClassifier(n_estimators=100, random_state=42)
    rf.fit(X_train, y_train)
    if HAS_XGBOOST:
        xgb_model = xgb.XGBClassifier(n_estimators=100, learning_rate=0.08, random_state=42, eval_metric="logloss")
        xgb_model.fit(X_train, y_train)
    else:
        xgb_model = rf

    # Held-out ROC AUC vs rule baseline
    rule_scores = X_test[:, 0] * 0.4 - X_test[:, 1] * 0.3 + X_test[:, 4] * 10.0
    baseline_auc = float(roc_auc_score(y_test, rule_scores))
    lr_auc = float(roc_auc_score(y_test, lr.predict_proba(X_test)[:, 1]))
    rf_auc = float(roc_auc_score(y_test, rf.predict_proba(X_test)[:, 1]))
    xgb_auc = float(roc_auc_score(y_test, xgb_model.predict_proba(X_test)[:, 1]))

    # ETA Regression
    eta_df = generate_synthetic_eta_data()
    eta_X = eta_df[["distance_km", "hour", "day_of_week", "traffic_factor"]].values
    eta_y = eta_df["duration_mins"].values
    e_split = int(len(eta_df) * 0.8)
    eta_rf = RandomForestRegressor(n_estimators=80, random_state=42)
    eta_rf.fit(eta_X[:e_split], eta_y[:e_split])
    eta_preds = eta_rf.predict(eta_X[e_split:])
    eta_baseline = np.full_like(eta_y[e_split:], np.mean(eta_y[:e_split]))
    eta_mae = float(mean_absolute_error(eta_y[e_split:], eta_preds))
    eta_baseline_mae = float(mean_absolute_error(eta_y[e_split:], eta_baseline))

    # Demand Forecasting Regression
    demand_df = generate_synthetic_demand_data()
    demand_features = ["hour", "day_of_week", "is_hub", "is_academic_session", "weather_rain"]
    d_X = demand_df[demand_features].values
    d_y = demand_df["demand_index"].values
    d_split = int(len(demand_df) * 0.8)
    demand_rf = RandomForestRegressor(n_estimators=80, random_state=42)
    demand_rf.fit(d_X[:d_split], d_y[:d_split])
    demand_preds = demand_rf.predict(d_X[d_split:])
    demand_baseline = np.full_like(d_y[d_split:], np.mean(d_y[:d_split]))
    demand_mae = float(mean_absolute_error(d_y[d_split:], demand_preds))
    demand_rmse = float(np.sqrt(mean_squared_error(d_y[d_split:], demand_preds)))
    demand_baseline_mae = float(mean_absolute_error(d_y[d_split:], demand_baseline))

    # Trust Anomaly Model (IsolationForest on behavioral non-protected signals)
    trust_df = generate_synthetic_trust_data()
    trust_features = ["total_requests", "cancel_ratio", "unique_drivers_contacted", "user_rating", "account_age_days"]
    trust_iforest = IsolationForest(contamination=0.05, random_state=42)
    trust_iforest.fit(trust_df[trust_features].values)

    artifacts = {
        "matching_lr.pkl": lr,
        "matching_rf.pkl": rf,
        "matching_xgb.pkl": xgb_model if HAS_XGBOOST else None,
        "eta_rf.pkl": eta_rf,
        "demand_rf.pkl": demand_rf,
        "trust_iforest.pkl": trust_iforest,
    }
    checksums = {}
    for fname, obj in artifacts.items():
        if obj is None:
            continue
        out_path = os.path.join(MODEL_DIR, fname)
        with open(out_path, "wb") as f:
            pickle.dump(obj, f)
        checksums[fname] = sha256_file(out_path)

    feature_stats = {
        col: {
            "mean": float(np.mean(ride_df[col].values)),
            "std": float(max(np.std(ride_df[col].values), 1e-6)),
        }
        for col in match_features
    }

    metadata = {
        "model_version": "2.0.0",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "dataset_source": dataset_label,
        "is_synthetic_training": dataset_label == "synthetic_development_data",
        "train_samples": split,
        "test_samples": len(ride_df) - split,
        "metrics": {
            "matching_roc_auc": {
                "baseline_rule": round(baseline_auc, 4),
                "logistic_regression": round(lr_auc, 4),
                "random_forest": round(rf_auc, 4),
                "xgboost": round(xgb_auc, 4),
            },
            "eta_mae_mins": {
                "baseline_mean": round(eta_baseline_mae, 3),
                "random_forest": round(eta_mae, 3),
            },
            "demand_mae_index": {
                "baseline_mean": round(demand_baseline_mae, 3),
                "random_forest": round(demand_mae, 3),
                "random_forest_rmse": round(demand_rmse, 3),
            },
        },
        "feature_drift_baseline": feature_stats,
        "artifact_checksums": checksums,
        "fairness_guardrails": {
            "trust_scoring_protected_attributes_excluded": True,
            "human_review_required_for_enforcement": True,
        },
    }

    with open(os.path.join(MODEL_DIR, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    print(json.dumps(metadata, indent=2))
    return metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train and evaluate CampusRideshare ML models")
    parser.add_argument("--dataset", type=str, default=None, help="Optional CSV telemetry dataset path")
    args = parser.parse_args()
    train_and_evaluate(args.dataset)
