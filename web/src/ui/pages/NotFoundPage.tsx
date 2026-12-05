import { ArrowLeft, Compass } from "lucide-react";
import { useNavigate } from "react-router";
import { Topbar } from "../app/Topbar";
import { Button } from "../components/Button";

export function NotFoundPage({ title = "Page not found", message = "The link may be wrong, or the page has moved." }: { title?: string; message?: string }) {
  const navigate = useNavigate();
  return (
    <>
      <Topbar crumbs={[{ label: "All projects", to: "/" }, { label: title }]} />
      <div className="center-state">
        <div>
          <span className="empty-icon"><Compass size={22} aria-hidden /></span>
          <h1 style={{ fontSize: "var(--text-xl)" }}>{title}</h1>
          <p>{message}</p>
          <Button icon={ArrowLeft} onClick={() => navigate("/")}>Back to projects</Button>
        </div>
      </div>
    </>
  );
}
