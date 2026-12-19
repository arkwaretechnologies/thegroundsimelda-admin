import { redirect } from "next/navigation";

export default function MembersPage() {
  redirect("/players?tab=members");
}