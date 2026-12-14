import { createContext, useContext } from "react";
import type { ProviderPreset } from "@fitproof/contracts";
import type { Tone } from "../components/ui";
import type { ProfileSummary } from "./profile";

export type PageId = "overview" | "profile" | "records" | "settings";

export type VaultStatus = "loading" | "missing" | "locked" | "unlocked";

export interface AppContextValue {
  activePage: PageId;
  vaultStatus: VaultStatus;
  profileName: string | null;
  profileSummary: ProfileSummary | null;
  apiOnline: boolean;
  providerPresets: ProviderPreset[];
  navigate: (page: PageId) => void;
  notify: (message: string, tone?: Tone) => void;
  createVault: (passphrase: string) => Promise<void>;
  unlockVault: (passphrase: string) => Promise<void>;
  lockVault: () => void;
  resetVault: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  openWorkbench: () => Promise<void>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) {
    throw new Error("useApp must be used inside <AppContext.Provider>.");
  }
  return value;
}
