import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs } from "./auth.helpers";

describe("preferences", () => {
  async function createUserWithPrefs(t: ReturnType<typeof testAs>) {
    return await t.mutation(api.users.getOrCreate, {
      externalId: "ext-pref",
      name: "Pref User",
    });
  }

  it("get returns preferences after user creation", async () => {
    const t = testAs("ext-pref");
    const userId = await createUserWithPrefs(t);
    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs).toMatchObject({
      theme: "dark",
      language: "en",
      chatPosition: "left",
      rtl: false,
      sidebarCollapsed: false,
      notifyDeploySuccess: true,
      notifyDeployFailure: true,
      notifyDomainStatus: true,
      notifyInvoiceFailures: true,
      notifySecurityAlerts: true,
      notifyIncidentEmails: true,
    });
  });

  it("setTheme updates theme", async () => {
    const t = testAs("ext-pref");
    const userId = await createUserWithPrefs(t);
    await t.mutation(api.preferences.setTheme, { userId, theme: "light" });
    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs!.theme).toBe("light");
  });

  it("setLanguage updates language", async () => {
    const t = testAs("ext-pref");
    const userId = await createUserWithPrefs(t);
    await t.mutation(api.preferences.setLanguage, { userId, language: "ja" });
    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs!.language).toBe("ja");
  });

  it("setChatPosition updates chatPosition", async () => {
    const t = testAs("ext-pref");
    const userId = await createUserWithPrefs(t);
    await t.mutation(api.preferences.setChatPosition, { userId, chatPosition: "right" });
    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs!.chatPosition).toBe("right");
  });
});
