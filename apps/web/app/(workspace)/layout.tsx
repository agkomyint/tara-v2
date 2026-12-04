import { WorkspaceRootScrollLock } from "@/components/workspace/workspace-root-scroll-lock";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <WorkspaceRootScrollLock />
      <WorkspaceShell>{children}</WorkspaceShell>
    </>
  );
}
