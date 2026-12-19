import { test, expect, type Page } from "@playwright/test";
import { getVerificationTokenForEmail, promoteUserRoleInDb } from "./helpers";

async function registerUserInUI(
  page: Page,
  opts: { email: string; password: string; fullName: string; major: string }
) {
  await page.goto("/register");
  await page.getByTestId("input-email").fill(opts.email);
  await page.getByTestId("input-password").fill(opts.password);
  await page.getByTestId("input-full-name").fill(opts.fullName);
  await page.getByTestId("input-major").fill(opts.major);
  await page.getByTestId("checkbox-terms").click();
  await page.getByTestId("button-create-account").click();
  await expect(page).toHaveURL(/\/verify-email/);
}

async function verifyUserViaLink(page: Page, email: string) {
  const token = await getVerificationTokenForEmail(email);
  await page.goto(`/verify-email?token=${encodeURIComponent(token)}`);
  await expect(page.getByText("Institutional Email Verified")).toBeVisible();
  await expect(page.getByTestId("badge-verified")).toBeVisible();
}

test.describe("CampusRideshare Browser E2E Journeys", () => {
  test("1. Registration validation, unverified gate, email verification, and profile persistence", async ({ page }) => {
    const ts = Date.now();
    const email = `pw_profile_${ts}@campus.edu`;

    // Reject non-institutional email client-side without navigating away
    await page.goto("/register");
    await page.getByTestId("input-email").fill("not_student@gmail.com");
    await page.getByTestId("input-password").fill("strongpassword123");
    await page.getByTestId("input-full-name").fill("Invalid User");
    await page.getByTestId("input-major").fill("CS");
    await page.getByTestId("checkbox-terms").click();
    await page.getByTestId("button-create-account").click();
    await expect(page.getByText(/valid university\/institutional email/i)).toBeVisible();
    await expect(page).toHaveURL(/\/register/);

    // Register valid .edu account -> redirected to /verify-email with Unverified badge
    await registerUserInUI(page, {
      email,
      password: "strongpassword123",
      fullName: "Playwright Student",
      major: "Computer Science",
    });
    await expect(page.getByTestId("badge-unverified")).toBeVisible();

    // Unverified user visiting /offer sees verification banner and is blocked from posting
    await page.goto("/offer");
    await expect(page.getByText(/Institutional email verification required/i)).toBeVisible();
    await page.getByTestId("input-origin").fill("Hostel A");
    await page.getByTestId("input-destination").fill("Airport");
    await page.getByTestId("input-date").fill("2026-11-20");
    await page.getByTestId("input-time").fill("09:00");
    await page.getByTestId("input-cost").fill("50");
    await page.getByTestId("button-create-offer").click();
    await expect(page).toHaveURL(/\/verify-email/);

    // Verify using real token from server logs
    await verifyUserViaLink(page, email);

    // Profile displays real zero stats (no hardcoded 12 kg / $45) and persists edits
    await page.goto("/profile");
    await expect(page.getByTestId("text-profile-co2")).toHaveText("0 kg");
    await expect(page.getByTestId("text-profile-savings")).toHaveText("₹0");
    await expect(page.getByTestId("text-profile-trips")).toHaveText("0");

    await page.getByTestId("button-edit-profile").click();
    await page.getByTestId("input-major").fill("Data Science");
    await page.getByTestId("button-save-profile").click();
    await expect(page.getByText("Senior in Data Science").or(page.getByText("Freshman in Data Science"))).toBeVisible();

    await page.reload();
    await expect(page.getByText(/in Data Science/)).toBeVisible();
  });

  test("2. Full ride lifecycle: Offer -> Search -> Request -> Accept -> Chat -> Complete -> Rate -> Real Stats", async ({
    browser,
  }) => {
    const ts = Date.now();
    const driverEmail = `pw_driver_${ts}@campus.edu`;
    const riderEmail = `pw_rider_${ts}@campus.edu`;
    const uniqueOrigin = `Hostel B E2E ${ts}`;

    const driverContext = await browser.newContext();
    const riderContext = await browser.newContext();
    const driverPage = await driverContext.newPage();
    const riderPage = await riderContext.newPage();

    try {
      // Register & verify Driver
      await registerUserInUI(driverPage, {
        email: driverEmail,
        password: "strongpassword123",
        fullName: "E2E Driver Maya",
        major: "Engineering",
      });
      await verifyUserViaLink(driverPage, driverEmail);

      // Register & verify Rider
      await registerUserInUI(riderPage, {
        email: riderEmail,
        password: "strongpassword123",
        fullName: "E2E Rider Rohan",
        major: "Economics",
      });
      await verifyUserViaLink(riderPage, riderEmail);

      // Driver offers a past/completed-window ride so completion is permitted
      await driverPage.goto("/offer");
      await driverPage.getByTestId("input-origin").fill(uniqueOrigin);
      await driverPage.getByTestId("input-destination").fill("Chandigarh Railway Station");
      await driverPage.getByTestId("input-date").fill("2026-11-20");
      await driverPage.getByTestId("input-time").fill("09:30");
      await driverPage.getByTestId("input-cost").fill("75");
      await driverPage.getByTestId("button-create-offer").click();

      await expect(driverPage).toHaveURL(/\/my-rides/);
      const offerCard = driverPage.locator('[data-testid^="card-offer-"]').filter({ hasText: uniqueOrigin }).first();
      await expect(offerCard).toBeVisible();

      // Rider searches and requests the ride
      await riderPage.goto("/search");
      await riderPage.getByTestId("input-origin").fill(uniqueOrigin);
      const rideCard = riderPage.locator('[data-testid^="card-ride-"]').filter({ hasText: uniqueOrigin }).first();
      await expect(rideCard).toBeVisible();
      await rideCard.locator('[data-testid^="button-request-"]').click();
      await expect(riderPage.getByText("Ride request sent!").first()).toBeVisible();

      // Driver manages ride & accepts rider's request
      await driverPage.reload();
      await offerCard.locator('[data-testid^="button-manage-"]').click();
      const manageDialog = driverPage.getByTestId("dialog-manage-ride");
      await expect(manageDialog).toBeVisible();
      await manageDialog.locator('[data-testid^="button-accept-request-"]').first().click();
      await expect(manageDialog.getByText("accepted")).toBeVisible();

      // Rider sees Accepted status and chats with Driver
      await riderPage.goto("/my-rides");
      const riderReqCard = riderPage.locator('[data-testid^="card-request-"]').filter({ hasText: uniqueOrigin }).first();
      await expect(riderReqCard.getByText("Accepted")).toBeVisible();
      await riderReqCard.locator('[data-testid^="button-contact-"]').click();

      const riderChat = riderPage.getByTestId("dialog-chat");
      await expect(riderChat).toBeVisible();
      await riderChat.getByTestId("input-chat-message").fill("At Hostel B gate!");
      await riderChat.getByTestId("button-send-chat").click();
      await expect(riderChat.getByText("At Hostel B gate!")).toBeVisible();

      // Driver sees rider's message and replies
      await manageDialog.locator('[data-testid^="button-message-passenger-"]').first().click();
      const driverChat = driverPage.getByTestId("dialog-chat");
      await expect(driverChat.getByText("At Hostel B gate!")).toBeVisible();
      await driverChat.getByTestId("input-chat-message").fill("On my way!");
      await driverChat.getByTestId("button-send-chat").click();
      await expect(driverChat.getByText("On my way!")).toBeVisible();

      // Close driver chat, mark ride completed
      await driverPage.keyboard.press("Escape");
      await expect(driverChat).toBeHidden();
      await manageDialog.getByTestId("button-complete-ride").click();
      await expect(manageDialog.getByText("completed", { exact: false }).first()).toBeVisible();

      // Rider reloads /my-rides, rates Driver
      await riderPage.reload();
      const completedReqCard = riderPage
        .locator('[data-testid^="card-request-"]')
        .filter({ hasText: uniqueOrigin })
        .first();
      await completedReqCard.locator('[data-testid^="button-rate-driver-"]').click();
      const ratingDialog = riderPage.getByTestId("dialog-rating");
      await expect(ratingDialog).toBeVisible();
      await ratingDialog.getByTestId("button-star-5").click();
      await ratingDialog.getByTestId("textarea-rating-comment").fill("Punctual and safe drive!");
      await ratingDialog.getByTestId("button-submit-rating").click();
      await expect(ratingDialog).toBeHidden();

      // Driver home dashboard reflects real persisted stats (1 completed ride -> 4.2 kg CO2, ₹150)
      await driverPage.goto("/");
      await expect(driverPage.getByTestId("text-home-co2")).toHaveText("4.2 kg");
      await expect(driverPage.getByTestId("text-home-savings")).toHaveText("₹150");
    } finally {
      await driverContext.close();
      await riderContext.close();
    }
  });

  test("3. External ride fallback sheet disclosures and fare-split calculator", async ({ page }) => {
    await page.goto("/search");
    await page.getByTestId("input-origin").fill("NonexistentCampusSpotXYZ");
    await expect(page.getByTestId("text-no-rides")).toBeVisible();

    await page.getByTestId("link-external-fallback-footer").click();
    const sheet = page.getByTestId("external-ride-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("external-safety-disclosure")).toBeVisible();
    await expect(sheet.getByTestId("external-privacy-disclosure")).toBeVisible();

    await sheet.getByTestId("input-fare-amount").fill("250");
    await sheet.getByTestId("input-fare-riders").fill("2");
    await expect(sheet.getByTestId("text-per-person-fare")).toHaveText("₹125");
  });

  test("4. Safety SOS live dispatch to Responder Console and acknowledge/resolve", async ({ browser }) => {
    const ts = Date.now();
    const responderEmail = `pw_responder_${ts}@campus.edu`;
    const studentEmail = `pw_sos_student_${ts}@campus.edu`;
    const sosMsg = `Emergency SOS E2E ${ts}`;

    const responderContext = await browser.newContext();
    const studentContext = await browser.newContext();
    const responderPage = await responderContext.newPage();
    const studentPage = await studentContext.newPage();

    try {
      // Register, verify, and promote Responder in DB
      await registerUserInUI(responderPage, {
        email: responderEmail,
        password: "strongpassword123",
        fullName: "Officer Priya",
        major: "Campus Security",
      });
      await verifyUserViaLink(responderPage, responderEmail);
      await promoteUserRoleInDb(responderEmail, "responder");

      // Reload responder page so header/user query sees responder role and navigates to /safety-console
      await responderPage.goto("/safety-console");
      await expect(responderPage.getByTestId("badge-incident-stream-status")).toHaveText(
        "Live Responder Stream Active"
      );

      // Register & verify Student (or just login/register) and trigger SOS from Dashboard
      await registerUserInUI(studentPage, {
        email: studentEmail,
        password: "strongpassword123",
        fullName: "Student Kabir",
        major: "Physics",
      });
      await studentPage.goto("/");
      await studentPage.getByTestId("button-emergency").click();
      await studentPage.getByTestId("button-broadcast-sos").click();
      const recordedBanner = studentPage.getByText(/Incident Recorded:\s*#[a-f0-9-]+/i);
      await expect(recordedBanner).toBeVisible();
      const recordedText = (await recordedBanner.textContent()) || "";
      const shortIdMatch = /#([a-f0-9]+)/i.exec(recordedText);
      const shortId = shortIdMatch ? `#${shortIdMatch[1]}` : "Emergency SOS triggered from student dashboard";
      await expect(studentPage.getByText(/Active Responders Online:\s*[1-9]/i)).toBeVisible();

      // Responder receives incident live on /safety-console and acknowledges + resolves it
      const incidentCard = responderPage
        .locator('[data-testid^="card-incident-"]')
        .filter({ hasText: shortId })
        .first();
      await expect(incidentCard).toBeVisible();
      await incidentCard.locator('[data-testid^="button-ack-"]').click();
      await expect(incidentCard.getByText("acknowledged")).toBeVisible();
      await incidentCard.locator('[data-testid^="button-resolve-"]').click();
      await expect(incidentCard).toBeHidden();
    } finally {
      await responderContext.close();
      await studentContext.close();
    }
  });
});
