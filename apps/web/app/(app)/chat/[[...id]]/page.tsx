import { ChatApp } from "@/components/chat/chat-app.tsx";

export const metadata = { title: "Chat · DocuMind" };

/** `/chat` and `/chat/{id}`: the client component reads the id from the URL. */
export default function ChatPage() {
  return <ChatApp />;
}
