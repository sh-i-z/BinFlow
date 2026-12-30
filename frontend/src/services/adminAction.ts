const SESSION_KEY = "binflow_admin_action_key";

export const getAdminActionHeaders = (): Record<string, string> => {
    let token = sessionStorage.getItem(SESSION_KEY);
    if (!token) {
        token = window.prompt("Enter the BinFlow admin action key:")?.trim() || "";
        if (!token) throw new Error("Admin action cancelled.");
        sessionStorage.setItem(SESSION_KEY, token);
    }
    return { "X-Admin-Token": token };
};
