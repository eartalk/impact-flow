import { inject, type InjectionKey } from "vue";
import type { AppController } from "./composables/useAppController";

export const AppContextKey: InjectionKey<AppController> = Symbol("ImpactFlowApp");

export function useAppContext() {
  const context = inject(AppContextKey);
  if (!context) {
    throw new Error("App context is not available");
  }
  return context;
}
