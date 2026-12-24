import type { Metadata } from "next";
import { SportShell } from "@/components/sport/SportShell";
import "./sport.css";

export const metadata: Metadata = {
  title: "Sport Vigil",
  description: "Soccer performance intelligence beside VIGIL.",
};

export default function SportLayout({ children }: { children: React.ReactNode }) {
  return <SportShell>{children}</SportShell>;
}
