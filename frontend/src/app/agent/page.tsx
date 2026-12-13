import { AgentApp } from "@/agent/AgentApp";

// One static page for the whole agent app, so it can be cached and used offline.
export const dynamic = "force-static";

export default function AgentPage() {
  return <AgentApp />;
}
