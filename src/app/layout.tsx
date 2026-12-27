import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "P-21 — Word Grid Strategy",
  description:
    "Play P-21 online with friends or offline with AI and Pass-and-Play. Created by Arafat Hasan Sowrov.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/p21-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/p21-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icons/p21-192.svg", sizes: "192x192", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "P-21", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2F6F62",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
