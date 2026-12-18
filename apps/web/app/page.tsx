import { redirect } from "next/navigation";
import { getSession } from "@/lib/session.ts";

export default async function Home() {
  redirect((await getSession()) ? "/documents" : "/login");
}
