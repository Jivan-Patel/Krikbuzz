import { LogOut, Radio, Shield, Trophy, User as UserIcon, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/auth';

export function Layout() {
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `px-3 py-1.5 rounded text-sm font-semibold transition-colors ${
      isActive ? 'bg-emerald-900 text-white' : 'text-emerald-50/90 hover:text-white hover:bg-emerald-800'
    }`;

  return (
    <div className="min-h-screen flex flex-col bg-paper-100 text-slate-900 pb-16 sm:pb-0">
      <header className="bg-emerald-700 text-white border-b border-emerald-900 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="font-extrabold text-lg sm:text-xl tracking-tight text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white rounded px-1"
            >
              krikbuzz<span className="font-semibold text-emerald-100 text-xs ml-1 uppercase">live</span>
            </Link>

            <nav aria-label="Main navigation" className="hidden sm:flex items-center gap-1">
              <NavLink to="/" end className={navLinkClass}>
                Matches
              </NavLink>
              <NavLink to="/matches/demo" className={navLinkClass}>
                Live Demo
              </NavLink>
              <NavLink to="/leaderboard" className={navLinkClass}>
                Leaderboard
              </NavLink>
              {user && (
                <NavLink to="/predictions" className={navLinkClass}>
                  My Predictions
                </NavLink>
              )}
              {user?.role === 'admin' && (
                <NavLink to="/admin" className={navLinkClass}>
                  <span className="inline-flex items-center gap-1">
                    <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                    Admin
                  </span>
                </NavLink>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {user ? (
              <>
                <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-medium text-emerald-50 bg-emerald-800/80 px-2.5 py-1 rounded">
                  <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{user.name}</span>
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs sm:text-sm font-semibold text-white bg-emerald-800 hover:bg-emerald-900 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Logout</span>
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-3 py-1.5 rounded text-sm font-semibold text-white hover:bg-emerald-800 transition-colors"
                >
                  Login
                </Link>
                <Link
                  to="/signup"
                  className="px-3 py-1.5 rounded text-sm font-bold bg-white text-turf-700 hover:bg-emerald-50 transition-colors"
                >
                  Sign Up
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-5 py-5">
        {!isOnline && (
          <div
            role="status"
            className="mb-4 rounded bg-amber-50 border border-amber-300 px-3.5 py-2 text-xs font-medium text-amber-900 flex items-center gap-2"
          >
            <WifiOff className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>Offline mode — showing cached scorecards. Live updates paused.</span>
          </div>
        )}
        <Outlet />
      </main>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 bg-white border-t border-paper-200 z-30 grid grid-cols-4 h-14 text-[11px] font-semibold"
      >
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 ${isActive ? 'text-turf-600' : 'text-slate-600'}`
          }
        >
          <Radio className="w-4 h-4" aria-hidden="true" />
          <span>Matches</span>
        </NavLink>
        <NavLink
          to="/matches/demo"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 ${isActive ? 'text-turf-600' : 'text-slate-600'}`
          }
        >
          <span className="inline-block w-2 h-2 rounded-full bg-red-600" aria-hidden="true" />
          <span>Demo</span>
        </NavLink>
        <NavLink
          to="/leaderboard"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 ${isActive ? 'text-turf-600' : 'text-slate-600'}`
          }
        >
          <Trophy className="w-4 h-4" aria-hidden="true" />
          <span>Ranks</span>
        </NavLink>
        <NavLink
          to={user ? '/predictions' : '/login'}
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 ${isActive ? 'text-turf-600' : 'text-slate-600'}`
          }
        >
          <UserIcon className="w-4 h-4" aria-hidden="true" />
          <span>{user ? 'Picks' : 'Sign In'}</span>
        </NavLink>
      </nav>
    </div>
  );
}
