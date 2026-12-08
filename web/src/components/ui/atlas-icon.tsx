import type { SVGProps } from "react";

const drawings = {
  chart: <><circle cx="12" cy="12" r="8.5" /><path d="m2 17 20-10M12 1v4m0 14v4" /><circle cx="12" cy="12" r="2" fill="currentColor" /></>,
  sphere: <><circle cx="12" cy="11" r="8" /><ellipse cx="12" cy="11" rx="8" ry="3.5" transform="rotate(-28 12 11)" /><path d="M2 13h20M12 19v3m-4 0h8" /></>,
  forecast: <><path d="M2 17h20M4 14a8 8 0 0 1 16 0M8 18v3m8-3v3" /><circle cx="16" cy="7" r="2" fill="currentColor" /></>,
  calendar: <><path d="M3 6h18v14H3zM3 10h18M7 3v5m10-5v5m-10 8h5" /><circle cx="16" cy="15" r="1.6" fill="currentColor" /></>,
  letter: <><path d="M2.5 5.5h19v13h-19zM3 6l9 7 9-7" /><circle cx="12" cy="12" r="2.2" fill="currentColor" /></>,
  aspect: <><circle cx="12" cy="12" r="9" /><path d="m4 16 9-13 6 15z" /></>,
  sound: <path d="M2 13h3l2-7 3 14 3-17 3 15 2-5h4" />,
  frame: <><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6" /><circle cx="12" cy="12" r="4" /></>,
  menu: <><path d="M3 7h18M3 17h18" /><circle cx="8" cy="7" r="2" fill="currentColor" /><circle cx="16" cy="17" r="2" fill="currentColor" /></>,
};

export function AtlasIcon({ name, ...props }: SVGProps<SVGSVGElement> & { name: keyof typeof drawings }) {
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}>{drawings[name]}</svg>;
}
