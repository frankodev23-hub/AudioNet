import type { ReactNode } from "react";
import SiteInteractions from "@/components/SiteInteractions";

export default function Template({ children }: { children: ReactNode }) {
  return (
    <SiteInteractions>
      <div className="audionet-page flex-1">{children}</div>
    </SiteInteractions>
  );
}
