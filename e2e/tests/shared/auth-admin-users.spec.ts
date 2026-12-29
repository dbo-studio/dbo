import { expect, request as pwRequest, test } from "@playwright/test";
import fs from "node:fs";
import { uniqueTestSuffix } from "../../fixtures/uniqueSuffix";
import { AuthPage } from "../../pages/AuthPage";
import { SettingsPage } from "../../pages/SettingsPage";

/**
 * Administration: user list, a user's page, shared connections. Requires E2E_LOCAL_AUTH=1.
 * Run: npm run test:auth
 */
test.describe("Administration users", () => {
  test.beforeEach(() => {
    test.skip(
      process.env.E2E_LOCAL_AUTH !== "1",
      "Set E2E_LOCAL_AUTH=1 to run local auth stack",
    );
  });

  test("admin creates a member and manages them from their page", async ({
    page,
  }, testInfo) => {
    const auth = new AuthPage(page);
    const settings = new SettingsPage(page);
    const adminEmail = process.env.E2E_ADMIN_EMAIL ?? "admin@example.com";
    const memberEmail = `admin_user_${uniqueTestSuffix(testInfo)}@example.com`;
    const memberTemp = "TempPass1!";
    const resetTemp = "TempPass2!";

    await test.step("admin signs in", async () => {
      await auth.loginAdmin();
    });

    await test.step("the user list opens, and an admin cannot disable themselves", async () => {
      await settings.open();
      await settings.navigateTo("Administration");
      await settings.expectAdminUsersList();
      await settings.openAdminUser(adminEmail);
      await expect(page.getByTestId("admin-user-totp")).toHaveText("Off");
      await expect(page.getByTestId("admin-user-disable")).toBeDisabled();
      await expect(page.getByText("Admins have every permission.", { exact: true })).toBeVisible();
      await settings.backToAdminUsers();
    });

    await test.step("creating a member opens their page", async () => {
      await settings.createAdminUser(memberEmail, memberTemp);
      await expect(settings.adminUserDetail().getByText("Must change password")).toBeVisible();
    });

    await test.step("permission switches save at once, also when flipped back to back", async () => {
      await expect(settings.adminPermission("Import data")).toBeChecked();
      await expect(settings.adminPermission("Database terminal")).not.toBeChecked();
      await settings.adminPermission("Import data").click();
      await settings.adminPermission("Database terminal").click();
      await settings.adminPermission("Reports").click();
      await expect
        .poll(async () => {
          const res = await page.request.get(`${process.env.PLAYWRIGHT_API_URL}/admin/users`, {
            headers: { "X-Client-Mode": "web" },
          });
          const users = (await res.json()).data as { email: string; permissions: Record<string, boolean> }[];
          return users.find((u) => u.email === memberEmail)?.permissions;
        })
        .toMatchObject({ "data.import": false, "data.export": true, "data.cli": true, "boards.reports": true });
      await expect(settings.adminPermission("Import data")).not.toBeChecked();
      await expect(settings.adminPermission("Database terminal")).toBeChecked();
    });

    await test.step("reset password from the user's page", async () => {
      await settings.resetAdminUserPassword();
      await settings.submitAdminResetPassword(resetTemp);
    });

    await test.step("open share connections modal for member", async () => {
      await expect(page.getByText("This user has no shared connections yet.")).toBeVisible();
      await settings.openAdminShareConnections();
      await expect(page.getByTestId("admin-share-picker-panel")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("admin-share-connections-modal")).toHaveCount(0);
    });

    await test.step("disable the member", async () => {
      await settings.disableAdminUser();
      await expect(settings.adminUserDetail().getByText("Disabled", { exact: true })).toBeVisible({
        timeout: 10000,
      });
      await expect(page.getByTestId("admin-user-disable")).toHaveText("Enable");
      await expect(page.getByTestId("admin-user-share-connections")).toBeDisabled();
    });

    await test.step("search narrows the list, which shows the new state", async () => {
      await settings.backToAdminUsers();
      await page.getByPlaceholder("Search users").fill(memberEmail);
      await expect(settings.adminUserRow(memberEmail)).toContainText("Disabled");
      await expect(settings.adminUserRow(adminEmail)).toHaveCount(0);
      await page.getByPlaceholder("Search users").fill("nobody-has-this");
      await expect(page.getByText("No users match your search.")).toBeVisible();
    });
  });

  test("admin shares a connection from the user's page and revokes it from the shares tab", async ({
    page,
  }, testInfo) => {
    const settings = new SettingsPage(page);
    const api = process.env.PLAYWRIGHT_API_URL ?? "";
    const headers = { "X-Client-Mode": "web" };
    const suffix = uniqueTestSuffix(testInfo);
    const memberEmail = `share_ui_${suffix}@example.com`;
    const name = `share-ui-${suffix}`.slice(0, 40);
    const ownName = `own-ui-${suffix}`.slice(0, 40);
    const file = testInfo.outputPath("share-ui.db");
    fs.writeFileSync(file, "");

    await new AuthPage(page).loginAdmin();
    const memberApi = await pwRequest.newContext({ extraHTTPHeaders: headers });

    try {
      await test.step("a member who may create connections owns one", async () => {
        const created = await page.request.post(`${api}/admin/users`, {
          data: {
            email: memberEmail,
            password: "TempPass1!",
            role: "member",
            permissions: { "connection.create": true },
          },
          headers,
        });
        expect(created.ok(), await created.text()).toBeTruthy();
        expect(
          (await memberApi.post(`${api}/auth/login`, { data: { email: memberEmail, password: "TempPass1!" } })).ok(),
        ).toBeTruthy();
        expect(
          (
            await memberApi.post(`${api}/auth/password`, {
              data: { currentPassword: "TempPass1!", password: "FinalPass1!", confirm: "FinalPass1!" },
            })
          ).ok(),
        ).toBeTruthy();
        const own = await memberApi.post(`${api}/connections`, {
          data: { name: ownName, type: "sqlite", options: { path: file } },
        });
        expect(own.ok(), await own.text()).toBeTruthy();
        const shared = await page.request.post(`${api}/connections`, {
          data: { name, type: "sqlite", options: { path: file } },
          headers,
        });
        expect(shared.ok(), await shared.text()).toBeTruthy();
      });

      await test.step("the picker offers other people's connections, not the member's own", async () => {
        await settings.open();
        await settings.navigateTo("Administration");
        await settings.openAdminUser(memberEmail);
        await settings.openAdminShareConnections();
        await expect(page.getByTestId(`admin-share-connection-${name}`)).toBeVisible();
        await expect(page.getByTestId(`admin-share-connection-${ownName}`)).toHaveCount(0);
      });

      await test.step("granting adds it to the user's page", async () => {
        await page.getByTestId(`admin-share-connection-${name}`).click();
        await page.getByTestId("admin-share-submit").click();
        await expect(page.getByTestId("admin-share-connections-modal")).toHaveCount(0);
        await expect(page.getByTestId(`admin-share-existing-${name}`)).toBeVisible();
      });

      await test.step("settings search opens the shares tab, where it can be revoked", async () => {
        await settings.navigateTo("General");
        await settings.searchAndOpen("Shared connections", "Shared connections");
        const row = settings.adminShareRow(name, memberEmail);
        await expect(row).toBeVisible({ timeout: 10000 });
        await page.getByTestId(`admin-share-revoke-${name}-${memberEmail}`).click();
        await expect(row).toHaveCount(0);
      });
    } finally {
      await memberApi.dispose();
    }
  });
});
