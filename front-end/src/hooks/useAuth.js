import { useContext } from "react";
import AuthContext from "../context/AuthContext";

const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  const { user, updateCurrentUser, ...rest } = context;

  // ✅ Simple helper for feature access
  const hasAccess = (key) => {
    if (!user) return false;
    return Boolean(user[key]);
  };

  // Hard developer check for developer-only surfaces. Deliberately does NOT use
  // hasPermission()/isAdmin bypass — only the developer role qualifies.
  const isDeveloper = Boolean(user?.userType === "developer");

  return {
    user,
    updateCurrentUser,
    hasAccess,  // <-- use this in components
    isDeveloper,
    ...rest,
  };
};

export default useAuth;
