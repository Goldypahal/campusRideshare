import json
import os
import pickle
import time
from contextlib import asynccontextmanager
from typing import Dict, List, Optional
import numpy as np
from fastapi import FastAPI, Response
from pydantic import BaseModel, Field

MODEL_DIR = os.path.join(os.path.dirname(__file__), "models")
METADATA_PATH = os.path.join(MODEL_DIR, "metadata.json")

matching_model = None
eta_model = None
demand_model = None
trust_model = None
model_metadata: Dict = {}
drift_stats = {
    "predictions_total": 0,
    "demand_predictions_total": 0,
    "trust_predictions_total": 0,
    "last_batch_max_z_drift": 0.0,
}

MODEL_REGISTRY = {
    "xgb": "matching_xgb.pkl",
    "rf": "matching_rf.pkl",
    "lr": "matching_lr.pkl",
}


def load_models():
    global matching_model, eta_model, demand_model, trust_model, model_metadata
    selected_type = os.getenv("MATCHING_MODEL_TYPE", "xgb")

    candidate_paths = [
        os.path.join(MODEL_DIR, MODEL_REGISTRY.get(selected_type, "matching_xgb.pkl")),
        os.path.join(MODEL_DIR, "matching_xgb.pkl"),
        os.path.join(MODEL_DIR, "matching_rf.pkl"),
        os.path.join(MODEL_DIR, "matching_lr.pkl"),
    ]

    for path in candidate_paths:
        if os.path.exists(path):
            try:
                with open(path, "rb") as f:
                    matching_model = pickle.load(f)
                break
            except Exception:
                continue

    for attr_name, fname in [
        ("eta", "eta_rf.pkl"),
        ("demand", "demand_rf.pkl"),
        ("trust", "trust_iforest.pkl"),
    ]:
        fpath = os.path.join(MODEL_DIR, fname)
        loaded = None
        if os.path.exists(fpath):
            try:
                with open(fpath, "rb") as f:
                    loaded = pickle.load(f)
            except Exception:
                loaded = None
        if attr_name == "eta":
            eta_model = loaded
        elif attr_name == "demand":
            demand_model = loaded
        elif attr_name == "trust":
            trust_model = loaded

    if os.path.exists(METADATA_PATH):
        try:
            with open(METADATA_PATH, "r", encoding="utf-8") as f:
                model_metadata = json.load(f)
        except Exception:
            model_metadata = {}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    load_models()
    yield


app = FastAPI(
    title="CampusRideshare ML Intelligence Microservice",
    description="Microservice for spatial route ranking, ETA prediction, demand forecasting, and human-reviewed trust risk signals.",
    version="2.0.0",
    lifespan=lifespan,
)


# --- Request / Response Schemas ---
class CandidateFeatures(BaseModel):
    ride_id: str
    route_overlap_pct: float = Field(..., ge=0, le=100)
    departure_diff_mins: float = Field(..., ge=0)
    pickup_dev_km: float = Field(..., ge=0)
    dest_dev_km: float = Field(..., ge=0)
    driver_rating: float = Field(4.5, ge=1.0, le=5.0)
    driver_trust_score: float = Field(85.0, ge=0, le=100)
    cancellation_rate: float = Field(0.0, ge=0, le=1.0)
    gender_pref_match: int = Field(1, ge=0, le=1)


class MatchRequest(BaseModel):
    user_id: Optional[str] = None
    candidates: List[CandidateFeatures]


class MatchPrediction(BaseModel):
    ride_id: str
    match_score: int
    match_probability: float
    reasons: List[str]


class MatchResponse(BaseModel):
    ranked_rides: List[MatchPrediction]
    model_version: str


class ETARequest(BaseModel):
    distance_km: float = Field(..., gt=0)
    departure_hour: int = Field(12, ge=0, le=23)
    day_of_week: int = Field(1, ge=0, le=6)


class ETAResponse(BaseModel):
    predicted_duration_mins: int
    confidence: float
    traffic_level: str


class DemandRequest(BaseModel):
    origin: str
    date: Optional[str] = None
    hour: int = Field(..., ge=0, le=23)
    day_of_week: int = Field(..., ge=0, le=6)
    is_academic_session: int = Field(1, ge=0, le=1)
    weather_rain: int = Field(0, ge=0, le=1)


class DemandResponse(BaseModel):
    demand_index: int
    demand_level: str
    recommendation_prompt: str
    model_backed: bool = False


class TrustRequest(BaseModel):
    user_id: str
    total_requests: int = Field(..., ge=0)
    cancellation_count: int = Field(..., ge=0)
    unique_drivers_contacted: int = Field(..., ge=0)
    user_rating: float = Field(..., ge=0.0, le=5.0)
    account_age_days: int = Field(..., ge=0)


class TrustResponse(BaseModel):
    trust_score: int
    is_suspicious: bool
    human_review_required: bool = False
    risk_factors: List[str]


def _update_feature_drift(matrix: np.ndarray) -> None:
    baseline = model_metadata.get("feature_drift_baseline")
    if not baseline or matrix.size == 0:
        return
    cols = [
        "route_overlap_pct",
        "departure_diff_mins",
        "pickup_dev_km",
        "dest_dev_km",
        "driver_rating",
        "driver_trust_score",
        "cancellation_rate",
        "gender_pref_match",
    ]
    max_z = 0.0
    for idx, col in enumerate(cols):
        stats = baseline.get(col)
        if not stats:
            continue
        col_mean = float(np.mean(matrix[:, idx]))
        z = abs(col_mean - stats["mean"]) / max(stats["std"], 1e-6)
        if z > max_z:
            max_z = z
    drift_stats["last_batch_max_z_drift"] = round(max_z, 3)


@app.get("/health")
def health_check():
    return {
        "status": "online",
        "service": "CampusRideshare ML Intelligence Core",
        "version": model_metadata.get("model_version", "2.0.0"),
        "matching_model_loaded": matching_model is not None,
        "eta_model_loaded": eta_model is not None,
        "demand_model_loaded": demand_model is not None,
        "trust_model_loaded": trust_model is not None,
        "is_synthetic_training": model_metadata.get("is_synthetic_training", True),
    }


@app.get("/models/metadata")
def get_model_metadata():
    return {
        "metadata": model_metadata,
        "monitoring": drift_stats,
    }


@app.get("/metrics")
def get_ml_metrics():
    lines = [
        f'campusride_ml_predictions_total {drift_stats["predictions_total"]}',
        f'campusride_ml_demand_predictions_total {drift_stats["demand_predictions_total"]}',
        f'campusride_ml_trust_predictions_total {drift_stats["trust_predictions_total"]}',
        f'campusride_ml_last_batch_max_z_drift {drift_stats["last_batch_max_z_drift"]}',
    ]
    return Response(content="\n".join(lines) + "\n", media_type="text/plain")


@app.post("/predict/matches", response_model=MatchResponse)
def predict_matches(req: MatchRequest):
    version = model_metadata.get("model_version", "v2-ml-ranker")
    if not req.candidates:
        return MatchResponse(ranked_rides=[], model_version=version)

    feature_matrix = [
        [
            c.route_overlap_pct,
            c.departure_diff_mins,
            c.pickup_dev_km,
            c.dest_dev_km,
            c.driver_rating,
            c.driver_trust_score,
            c.cancellation_rate,
            c.gender_pref_match,
        ]
        for c in req.candidates
    ]

    X = np.array(feature_matrix)
    _update_feature_drift(X)
    drift_stats["predictions_total"] += len(req.candidates)

    if matching_model is not None:
        try:
            probs = matching_model.predict_proba(X)[:, 1]
        except Exception:
            probs = [0.5] * len(X)
    else:
        probs = []
        for c in req.candidates:
            raw = (c.route_overlap_pct * 0.4 - c.departure_diff_mins * 0.3 + c.driver_rating * 10) / 100
            probs.append(float(np.clip(raw, 0.1, 0.99)))

    predictions = []
    for c, prob in zip(req.candidates, probs):
        score = int(round(float(prob) * 100))
        reasons = []
        if c.route_overlap_pct >= 80:
            reasons.append(f"High route overlap ({int(c.route_overlap_pct)}%)")
        elif c.route_overlap_pct >= 50:
            reasons.append(f"{int(c.route_overlap_pct)}% route similarity")

        if c.departure_diff_mins <= 15:
            reasons.append(f"Departure within {int(c.departure_diff_mins)} mins")

        if c.driver_rating >= 4.5:
            reasons.append(f"{c.driver_rating}★ highly rated driver")

        if c.driver_trust_score >= 85:
            reasons.append("Verified high trust rating")

        predictions.append(
            MatchPrediction(
                ride_id=c.ride_id,
                match_score=score,
                match_probability=round(float(prob), 4),
                reasons=reasons,
            )
        )

    predictions.sort(key=lambda x: x.match_score, reverse=True)
    return MatchResponse(ranked_rides=predictions, model_version=version)


@app.post("/predict/eta", response_model=ETAResponse)
def predict_eta(req: ETARequest):
    traffic_factor = 1.6 if (8 <= req.departure_hour <= 10 or 17 <= req.departure_hour <= 19) else 1.0
    traffic_level = "High" if traffic_factor > 1.2 else "Normal"

    if eta_model is not None:
        try:
            X = np.array([[req.distance_km, req.departure_hour, req.day_of_week, traffic_factor]])
            duration = float(eta_model.predict(X)[0])
        except Exception:
            duration = req.distance_km * 2.2 * traffic_factor
    else:
        duration = req.distance_km * 2.2 * traffic_factor

    duration_mins = max(5, int(round(duration)))
    confidence = 0.88 if req.distance_km <= 30 else 0.75

    return ETAResponse(
        predicted_duration_mins=duration_mins,
        confidence=confidence,
        traffic_level=traffic_level,
    )


@app.post("/predict/demand", response_model=DemandResponse)
def predict_demand(req: DemandRequest):
    drift_stats["demand_predictions_total"] += 1
    is_hub = 1 if any(term in req.origin.lower() for term in ["railway", "station", "airport", "gate", "sector 17"]) else 0

    if demand_model is not None:
        try:
            X = np.array([[req.hour, req.day_of_week, is_hub, req.is_academic_session, req.weather_rain]])
            pred = float(demand_model.predict(X)[0])
            index = int(np.clip(round(pred), 5, 100))
            model_backed = True
        except Exception:
            index = 50
            model_backed = False
    else:
        is_friday_evening = (req.day_of_week == 4) and (16 <= req.hour <= 19)
        is_monday_morning = (req.day_of_week == 0) and (7 <= req.hour <= 9)
        if is_friday_evening and is_hub:
            index = 92
        elif is_monday_morning:
            index = 78
        elif 11 <= req.hour <= 15:
            index = 45
        else:
            index = 22
        model_backed = False

    if index >= 80:
        level = "Very High"
        prompt = "Very high demand expected for this corridor. Post your ride early to lock in riders."
    elif index >= 60:
        level = "High"
        prompt = "High commute demand expected around this time window."
    elif index >= 35:
        level = "Medium"
        prompt = "Moderate campus travel demand expected."
    else:
        level = "Low"
        prompt = "Low demand window."

    return DemandResponse(
        demand_index=index,
        demand_level=level,
        recommendation_prompt=prompt,
        model_backed=model_backed,
    )


@app.post("/predict/trust", response_model=TrustResponse)
def predict_trust(req: TrustRequest):
    """Behavioral anomaly & trust signal scoring. Safety enforcement remains human-reviewed."""
    drift_stats["trust_predictions_total"] += 1
    risk_factors = []

    cancel_ratio = req.cancellation_count / max(req.total_requests, 1)
    if cancel_ratio > 0.6 and req.total_requests >= 5:
        risk_factors.append(f"High cancellation rate ({int(cancel_ratio * 100)}%)")

    if req.unique_drivers_contacted >= 10 and req.cancellation_count >= 5:
        risk_factors.append("High volume request-and-cancel behavioral pattern")

    if req.user_rating < 3.5 and req.total_requests >= 3:
        risk_factors.append(f"Low completed-trip rating ({req.user_rating}★)")

    anomaly_flag = False
    if trust_model is not None:
        try:
            X = np.array([[
                req.total_requests,
                cancel_ratio,
                req.unique_drivers_contacted,
                req.user_rating,
                req.account_age_days,
            ]])
            pred = int(trust_model.predict(X)[0])
            if pred == -1:
                anomaly_flag = True
                risk_factors.append("Behavioral anomaly flagged for moderator review")
        except Exception:
            pass

    base_score = 100 - int(cancel_ratio * 40) - len(risk_factors) * 15
    if req.account_age_days < 7:
        base_score -= 10

    final_trust = max(10, min(100, base_score))
    is_suspicious = len(risk_factors) >= 2 or final_trust < 40 or anomaly_flag

    return TrustResponse(
        trust_score=final_trust,
        is_suspicious=is_suspicious,
        human_review_required=is_suspicious,
        risk_factors=risk_factors,
    )
