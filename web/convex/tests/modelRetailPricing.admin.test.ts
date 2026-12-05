import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAnon, testAs } from "./auth.helpers";

describe("modelRetailPricing.listWithWholesale", () => {
  it("does not reveal wholesale cost and margin to anonymous or ordinary callers", async () => {
    await expect(testAnon().query(api.modelRetailPricing.listWithWholesale, {})).rejects.toThrow();
    const user = testAs("ext-user");
    await user.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(user.query(api.modelRetailPricing.listWithWholesale, {})).rejects.toThrow(/forbidden/);
  });

  it("serves admins", async () => {
    const t = await seedFounder();
    expect(Array.isArray(await t.query(api.modelRetailPricing.listWithWholesale, {}))).toBe(true);
  });
});
