import { useHolidayDecorSetting } from "./useHolidayDecorSetting";
import { useHolidaySeason } from "./useHolidaySeason";

// True while the Christmas decorations should show: Dec 1 – Jan 6 (Asia/Manila)
// and the Appearance switch is on.
export function useHolidayOn() {
  return useHolidaySeason(useHolidayDecorSetting());
}
