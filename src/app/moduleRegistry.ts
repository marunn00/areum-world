import type { FeatureModule, TabId } from "@/core/featureRegistry";
import { homeModule } from "@/features/home";
import { learnModule } from "@/features/learn";
import { recModule } from "@/features/rec";
import { localModule } from "@/features/local";
import { roomModule } from "@/features/room";

export const FEATURE_MODULES: FeatureModule[] = [
  homeModule,
  learnModule,
  recModule,
  localModule,
  roomModule,
].sort((a, b) => (a.navItem?.order ?? 99) - (b.navItem?.order ?? 99));

export function getModuleByTab(tab: TabId): FeatureModule {
  return FEATURE_MODULES.find((m) => m.navItem?.id === tab) ?? homeModule;
}
