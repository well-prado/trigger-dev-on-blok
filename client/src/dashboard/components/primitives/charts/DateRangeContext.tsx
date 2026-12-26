// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/charts/DateRangeContext.tsx.
import { createContext, useContext } from "react";

type DateRangeContextType = {
  /** Start date as ISO string (YYYY-MM-DD) or custom format */
  startDate: string;
  /** End date as ISO string (YYYY-MM-DD) or custom format */
  endDate: string;
  setDateRange: (startDate: string, endDate: string) => void;
  resetDateRange: () => void;
};

const DateRangeContext = createContext<DateRangeContextType | null>(null);

export function useDateRange(): DateRangeContextType | null {
  const context = useContext(DateRangeContext);
  if (!context) {
    return null;
  }
  return context;
}
