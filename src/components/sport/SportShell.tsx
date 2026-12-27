"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/sport/film", label: "My kid" },
  { href: "/sport", label: "Team" },
  { href: "/sport#matches", label: "Matches" },
  { href: "/sport#players", label: "Players" },
  { href: "/sport#training", label: "Training" },
  { href: "/sport/account", label: "Account and privacy" },
];

export function SportShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="sport-app">
      <div className="sport-shell">
        <aside className="sport-rail">
          <Link href="/sport" className="sport-brand">
            VIGIL2
            <span>Soccer player studio</span>
          </Link>
          <nav className="sport-nav">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className={pathname === item.href ? "is-on" : undefined}>
                {item.label}
              </Link>
            ))}
          </nav>
          <button type="button" className="sport-btn" style={{marginTop:"auto"}} onClick={async()=>{const response=await fetch("/api/auth/logout",{method:"POST"});if(response.ok||response.status===401)window.location.assign("/login");else window.alert("Could not sign out. Please try again.");}}>Sign out</button>
        </aside>
        <div className="sport-main">{children}</div>
      </div>
    </div>
  );
}
