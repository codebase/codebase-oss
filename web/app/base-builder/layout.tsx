import type { Metadata } from "next";

import "./builder.css";
import { Web3Provider } from "@/components/providers/Web3Provider";
import { buildMetadata } from "@/lib/seo/metadata";
import { FarcasterMiniAppBridge } from "./FarcasterMiniAppBridge";

export const metadata: Metadata = buildMetadata({
  title: "Build a Base App with AI",
  description:
    "Describe an idea and get a working Base app: wallet connection, onchain transactions previewed on Base Sepolia and published to Base mainnet, source export, and publishing built in.",
  pathname: "/base-builder",
  category: "marketing",
  keywords: [
    "Base app builder",
    "AI Base app builder",
    "onchain app builder",
    "Base developer tools",
  ],
});

// The builder is itself a Base app: wrap the route in the web3 provider so the
// connect button works. Self-contained from the rest of the app's chrome.
export default function BaseBuilderLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Web3Provider>
      <FarcasterMiniAppBridge />
      {children}
    </Web3Provider>
  );
}
