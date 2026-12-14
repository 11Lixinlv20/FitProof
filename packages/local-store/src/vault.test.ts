import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { EncryptedVault, VaultError } from "../src/vault";

let counter = 0;
const vaults: EncryptedVault[] = [];

function makeVault(): EncryptedVault {
  counter += 1;
  const vault = new EncryptedVault(`fitproof-test-${counter}`);
  vaults.push(vault);
  return vault;
}

afterEach(async () => {
  await Promise.all(vaults.splice(0).map((vault) => vault.clear().catch(() => undefined)));
});

describe("EncryptedVault", () => {
  it("creates, stores, reads and locks", async () => {
    const vault = makeVault();
    await vault.create("correct horse battery staple", 1_000);
    expect(vault.isUnlocked).toBe(true);

    await vault.put("profile", { name: "林禾", stage: "profile_ready" });
    await expect(vault.get("profile")).resolves.toEqual({
      name: "林禾",
      stage: "profile_ready",
    });

    vault.lock();
    expect(vault.isUnlocked).toBe(false);
    await expect(vault.get("profile")).rejects.toMatchObject({ code: "LOCKED" });

    await vault.unlock("wrong passphrase").catch((error) => {
      expect(error).toBeInstanceOf(VaultError);
      expect(error.code).toBe("INVALID_PASSPHRASE");
    });
    await vault.unlock("correct horse battery staple");
    await expect(vault.get("profile")).resolves.toEqual({
      name: "林禾",
      stage: "profile_ready",
    });
  });

  it("lists and deletes records", async () => {
    const vault = makeVault();
    await vault.create("correct horse battery staple", 1_000);
    await vault.put("a", { value: 1 });
    await vault.put("b", { value: 2 });

    const records = await vault.list<{ value: number }>();
    expect(records.map((record) => record.id).sort()).toEqual(["a", "b"]);

    await vault.delete("a");
    await expect(vault.get("a")).resolves.toBeNull();
  });

  it("lists records by prefix", async () => {
    const vault = makeVault();
    await vault.create("correct horse battery staple", 1_000);
    await vault.put("profile:document", { name: "doc" });
    await vault.put("profile:facts", { facts: 2 });
    await vault.put("other", { keep: true });

    const profile = await vault.listByPrefix<{ name?: string; facts?: number }>("profile:");
    expect(profile.map((record) => record.id).sort()).toEqual([
      "profile:document",
      "profile:facts",
    ]);
  });

  it("changes the passphrase without losing data", async () => {
    const vault = makeVault();
    await vault.create("correct horse battery staple", 1_000);
    await vault.put("profile", { name: "林禾" });

    await vault.changePassphrase("correct horse battery staple", "a new passphrase");
    vault.lock();
    await expect(vault.unlock("correct horse battery staple")).rejects.toMatchObject({
      code: "INVALID_PASSPHRASE",
    });
    await vault.unlock("a new passphrase");
    await expect(vault.get("profile")).resolves.toEqual({ name: "林禾" });
  });

  it("exports and imports an encrypted backup", async () => {
    const source = makeVault();
    await source.create("correct horse battery staple", 1_000);
    await source.put("profile", { name: "林禾" });
    const backup = await source.exportBackup();

    const target = makeVault();
    await target.importBackup("correct horse battery staple", backup);
    await expect(target.get("profile")).resolves.toEqual({ name: "林禾" });
  });

  it("rejects weak passphrases", async () => {
    const vault = makeVault();
    await expect(vault.create("short", 1_000)).rejects.toMatchObject({
      code: "WEAK_PASSPHRASE",
    });
  });

  it("can be cleared and recreated", async () => {
    const vault = makeVault();
    await vault.create("correct horse battery staple", 1_000);
    await vault.put("profile", { name: "林禾" });
    await vault.clear();
    expect(vault.isUnlocked).toBe(false);
    await expect(vault.exists()).resolves.toBe(false);

    await vault.create("a new passphrase", 1_000);
    await expect(vault.get("profile")).resolves.toBeNull();
  });
});
