import type { Metadata } from "next";
import { SecretViewer } from "@/features/view/secret-viewer";

export const metadata: Metadata = {
  title: "Open secret",
};

export default async function SecretPage({ params }: PageProps<"/p/[id]">) {
  const { id } = await params;
  return <SecretViewer pasteId={id} />;
}
