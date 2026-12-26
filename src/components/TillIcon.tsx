import React, { createContext, useContext } from "react";
import Feather from "@expo/vector-icons/Feather";

// A cashier can change language without restarting or changing the device locale.
export const NavigationRTL = createContext(false);
type Props = React.ComponentProps<typeof Feather>;
const mirrored: Partial<Record<Props["name"], Props["name"]>> = {
  "arrow-left": "arrow-right",
  "arrow-right": "arrow-left",
  "chevron-left": "chevron-right",
  "chevron-right": "chevron-left",
};

export default function TillIcon({ name, ...props }: Props) {
  const rtl = useContext(NavigationRTL);
  return <Feather {...props} name={rtl ? (mirrored[name] ?? name) : name} />;
}
