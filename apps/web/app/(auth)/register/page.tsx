import { AuthForm } from "@/components/auth-form.tsx";

export const metadata = { title: "Create account · DocuMind" };

export default function RegisterPage() {
  return <AuthForm mode="register" />;
}
