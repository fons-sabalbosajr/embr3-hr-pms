import { useEffect, useState } from "react";
import axios from "../../api/axiosInstance";

export const SYMBOL_RX = /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/;

const DEFAULT_RULES = {
  passwordMinLength: 8,
  passwordRequiresNumber: true,
  passwordRequiresSymbol: true,
};

/** Password policy from the public security settings (same as the server). */
export function usePasswordRules() {
  const [rules, setRules] = useState(DEFAULT_RULES);
  useEffect(() => {
    let mounted = true;
    axios
      .get("/public/security-settings")
      .then((r) => mounted && r.data && setRules({ ...DEFAULT_RULES, ...r.data }))
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  return rules;
}

/** antd Form rules for a new-password field. */
export const passwordFieldRules = (rules) => [
  { required: true, message: "Please enter a password" },
  { min: rules.passwordMinLength, message: `At least ${rules.passwordMinLength} characters` },
  ...(rules.passwordRequiresNumber ? [{ pattern: /\d/, message: "Must contain a number" }] : []),
  ...(rules.passwordRequiresSymbol ? [{ pattern: SYMBOL_RX, message: "Must contain a special character" }] : []),
];

/** antd Form rules for a confirm field that must equal `field`. */
export const confirmFieldRules = (field = "password") => [
  { required: true, message: "Please confirm your password" },
  ({ getFieldValue }) => ({
    validator(_, value) {
      return !value || getFieldValue(field) === value
        ? Promise.resolve()
        : Promise.reject(new Error("Passwords do not match"));
    },
  }),
];
