import { AuthForm } from "@/components/auth-form.tsx";

export const metadata = { title: "Log in · DocuMind" };

export default function LoginPage() {
  return <AuthForm mode="login" />;
}
