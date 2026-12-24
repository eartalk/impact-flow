import { reactive, ref, type Ref } from "vue";
import type { AuthSession } from "@impact-flow/contracts";
import { api } from "../api";

interface AuthSessionDependencies {
  loadData(): Promise<void>;
  startBackgroundTasks(): void;
  stopBackgroundTasks(): void;
  resetState(): void;
  notifyError(error: unknown, fallback: string): void;
}

/** 登录、首次初始化与退出登录的唯一状态入口。 */
export function useAuthSession(deps: AuthSessionDependencies) {
  const authLoading = ref(true);
  const authSubmitting = ref(false);
  const bootstrapRequired = ref(false);
  const currentSession: Ref<AuthSession | null> = ref(null);

  const loginForm = reactive({ username: "", password: "" });
  const bootstrapForm = reactive({
    username: "admin",
    password: "",
    displayName: "系统管理员",
  });

  async function initializeAuth() {
    authLoading.value = true;
    try {
      const status = await api.getBootstrapStatus();
      bootstrapRequired.value = status.required;
      if (!status.required) {
        try {
          currentSession.value = await api.getCurrentSession();
          await deps.loadData();
          deps.startBackgroundTasks();
        } catch {
          currentSession.value = null;
        }
      }
    } catch (error) {
      deps.notifyError(error, "认证服务不可用");
    } finally {
      authLoading.value = false;
    }
  }

  async function submitAuth() {
    authSubmitting.value = true;
    try {
      currentSession.value = bootstrapRequired.value
        ? await api.bootstrap(bootstrapForm)
        : await api.login(loginForm);
      bootstrapRequired.value = false;
      loginForm.password = "";
      bootstrapForm.password = "";
      await deps.loadData();
      deps.startBackgroundTasks();
    } catch (error) {
      deps.notifyError(error, "登录失败");
    } finally {
      authSubmitting.value = false;
    }
  }

  async function logout() {
    try {
      await api.logout();
    } finally {
      deps.stopBackgroundTasks();
      currentSession.value = null;
      deps.resetState();
    }
  }

  return {
    authLoading,
    authSubmitting,
    bootstrapRequired,
    currentSession,
    loginForm,
    bootstrapForm,
    initializeAuth,
    submitAuth,
    logout,
  };
}
