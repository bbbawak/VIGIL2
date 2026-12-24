import type {Metadata} from "next";
import "./base.css";
export const metadata:Metadata={title:"VIGIL2",description:"Private athlete match review"};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}