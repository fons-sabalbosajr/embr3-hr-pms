import { CheckCircleFilled, MinusCircleOutlined } from "@ant-design/icons";
import { SYMBOL_RX } from "./passwordPolicy";

/** Live checklist shown under a new-password field. */
export default function PasswordChecklist({ value = "", rules }) {
  const items = [
    { ok: value.length >= rules.passwordMinLength, label: `At least ${rules.passwordMinLength} characters` },
    rules.passwordRequiresNumber && { ok: /\d/.test(value), label: "Contains a number" },
    rules.passwordRequiresSymbol && { ok: SYMBOL_RX.test(value), label: "Contains a special character" },
  ].filter(Boolean);
  return (
    <ul className="as-policy" aria-label="Password requirements">
      {items.map((i) => (
        <li key={i.label} className={i.ok ? "is-met" : ""}>
          {i.ok ? <CheckCircleFilled /> : <MinusCircleOutlined />}
          {i.label}
        </li>
      ))}
    </ul>
  );
}
