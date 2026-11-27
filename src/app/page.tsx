import { messages } from "@/lib/i18n/messages";
import Link from "next/link";

export default function HomePage() {
  const copy = messages.en.home;

  return (
    <main>
      <p>{copy.brand}</p>
      <h1>{copy.title}</h1>
      <p>{copy.description}</p>
      <p>{copy.status}</p>
      <Link href="/go">{copy.broadcasterLink}</Link>
    </main>
  );
}
