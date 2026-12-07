import type { Metadata } from "next";
import { AdminAnalyticsClient } from "@/components/AdminAnalyticsClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin Analytics & Health",
};

export default function AdminHomePage() {
  return <AdminAnalyticsClient />;
}
