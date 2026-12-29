import { Link, useNavigate, useLocation } from 'react-router-dom';

export default function Navbar() {
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = () => {
    localStorage.removeItem('token');
    navigate('/login');
  };

  if (location.pathname === '/login' || location.pathname === '/') {
    return null;
  }

  const navLinkClass = (path) =>
    `rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
      location.pathname === path
        ? 'bg-[#151C28] text-[#E2E8F0] border border-[#242F42]'
        : 'text-slate-400 hover:bg-[#151C28]/60 hover:text-slate-200 border border-transparent'
    }`;

  return (
    <nav className="sticky top-0 z-50 border-b border-[#242F42] bg-[#0B0F19]/95 backdrop-blur">
      <div className="mx-auto flex h-16 w-[92%] max-w-[1440px] items-center justify-between px-2 sm:px-4">
        <Link to="/dashboard" className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 7v10c0 2 1 3 3 3h10c2 0 3-1 3-3V7c0-2-1-3-3-3H7c-2 0-3 1-3 3z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 10l2 2-2 2m4 0h2" />
            </svg>
          </div>
          <span className="text-[20px] font-semibold tracking-tight text-[#E2E8F0]">
            QueryGenie
          </span>
          <span className="hidden rounded-md border border-[#242F42] bg-[#151C28] px-2 py-0.5 font-mono text-[11px] text-emerald-400 sm:inline">
            AST-Validated
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <Link to="/dashboard" className={navLinkClass('/dashboard')}>
            Workspace
          </Link>
          <Link to="/history" className={navLinkClass('/history')}>
            History
          </Link>
          <div className="mx-2 h-5 w-px bg-[#242F42]" />
          <button
            onClick={handleLogout}
            className="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-400 transition-colors hover:bg-[#151C28]/60 hover:text-slate-200"
          >
            Log out
          </button>
        </div>
      </div>
    </nav>
  );
}
