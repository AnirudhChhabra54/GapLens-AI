// Window events that let page content trigger app-shell UI without prop drilling.
export const OPEN_COURSE_SETTINGS_EVENT = "gaplens:open-course-settings";

export function openCourseSettings(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_COURSE_SETTINGS_EVENT));
}
