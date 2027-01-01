import React, { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Box, Button, Drawer, IconButton, Tooltip, useMediaQuery } from '@mui/material';
import {
  Menu, DashboardOutlined, CloudUploadOutlined, DescriptionOutlined, PeopleOutline,
  History, PersonOutline, Logout, BusinessOutlined, AssessmentOutlined, TrendingUp,
  Search, ChevronLeft, ChevronRight, FactCheckOutlined, Close, ManageSearch,
} from '@mui/icons-material';
import { useAuth } from '../contexts/AuthContext';
import { useColorMode } from '../contexts/ThemeModeContext';
import Footer from './Footer';

const sections = [
  ['Audit work', [
    ['/dashboard', 'Overview', DashboardOutlined],
    ['/reports', 'Audit reports', DescriptionOutlined],
    ['/upload', 'Upload reports', CloudUploadOutlined],
  ]],
  ['Analysis', [
    ['/analytics', 'Report analytics', AssessmentOutlined],
    ['/trend-forecasting', 'Trends and forecasts', TrendingUp],
    ['/ml-analytics', 'Risk analysis', ManageSearch],
  ]],
  ['Administration', [
    ['/users', 'Users and roles', PeopleOutline],
    ['/agencies', 'Audit agencies', BusinessOutlined],
    ['/audit-logs', 'Activity log', History],
  ], true],
  ['Account', [['/profile', 'My profile', PersonOutline]]],
];

export function Masthead({ children }) {
  const { isLight, toggleColorMode } = useColorMode();
  const [size, setSize] = useState(() => {
    try { return Number(localStorage.getItem('auditTextSize')) || 100; }
    catch { return 100; }
  });
  useEffect(() => {
    document.documentElement.style.fontSize = Math.min(125, Math.max(90, size)) + '%';
    try { localStorage.setItem('auditTextSize', String(size)); } catch { /* Session only */ }
  }, [size]);
  return (
    <header className="mast">
      <div className="utilities">
        <a href="#content" className="skip">Skip to main content</a>
        <span className="ministry">Government of India &nbsp; | &nbsp; Ministry of Electronics and Information Technology</span>
        <div className="tools" role="group" aria-label="Display settings">
          <button aria-label="Decrease text size" disabled={size <= 90} onClick={() => setSize(Math.max(90, size - 10))}>A−</button>
          <button aria-label="Reset text size" onClick={() => setSize(100)}>A</button>
          <button aria-label="Increase text size" disabled={size >= 125} onClick={() => setSize(Math.min(125, size + 10))}>A+</button>
          <button onClick={toggleColorMode}>{isLight ? 'Dark mode' : 'Light mode'}</button>
        </div>
      </div>
      <div className="identity">
        <FactCheckOutlined className="brand-icon" />
        <div><strong>Cyber Audit Report Management</strong>
          <div className="agency">Indian Computer Emergency Response Team (CERT-In)</div>
        </div>
        {children}
      </div>
    </header>
  );
}

export default function Layout() {
  const { user, logout, isAdmin } = useAuth();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const mobile = useMediaQuery('(max-width: 1000px)');
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [query, setQuery] = useState('');
  const groups = sections.filter(([, , admin]) => !admin || isAdmin());
  const detail = pathname.startsWith('/reports/');
  const active = detail ? '/reports' : pathname;
  const title = detail ? 'Report details' : groups.flatMap(([, items]) => items).find(([path]) => path === active)?.[1];
  useEffect(() => {
    setOpen(false);
    document.title = (title || 'Audit reports') + ' | Cyber Audit Report Management';
    document.getElementById('content')?.focus();
    window.scrollTo(0, 0);
  }, [pathname, title]);
  useEffect(() => {
    const params = new URLSearchParams(search);
    setQuery(pathname === '/reports' ? params.get('q') || params.get('search') || '' : '');
  }, [pathname, search]);

  const rail = compact && !mobile;
  const navigation = (
    <nav aria-label="Main navigation" id="portal-navigation" className={rail ? 'side compact' : 'side'}>
      <div className="nav-head">
        {!rail && <strong>Menu</strong>}
        <IconButton aria-expanded={!rail} aria-label={mobile ? 'Close menu' : rail ? 'Expand menu' : 'Collapse menu'}
          onClick={() => mobile ? setOpen(false) : setCompact(!compact)}>
          {mobile ? <Close /> : rail ? <ChevronRight /> : <ChevronLeft />}
        </IconButton>
      </div>
      {groups.map(([heading, items]) => (
        <section key={heading} aria-label={heading}>
          {!rail && <div className="group-title">{heading}</div>}
          {items.map(([path, name, Icon]) => (
            <Tooltip key={path} title={rail ? name : ''} placement="right">
              <Link to={path} aria-label={name} aria-current={active === path ? 'page' : undefined}
                onClick={() => setOpen(false)}>
                <Icon fontSize="small" />{!rail && name}
              </Link>
            </Tooltip>
          ))}
        </section>
      ))}
    </nav>
  );

  return (
    <>
      <Masthead>
        <div className="account">
          <Link to="/profile">{user?.full_name || user?.username}</Link>
          <Button color="inherit" startIcon={<Logout />} onClick={async () => {
            await logout();
            navigate('/login', { replace: true });
          }}>Sign out</Button>
        </div>
      </Masthead>
      <div className="command">
        {mobile && <Button color="inherit" startIcon={<Menu />} aria-controls={open ? "portal-navigation" : undefined} aria-expanded={open} onClick={() => setOpen(true)}>Menu</Button>}
        <nav className="trail" aria-label="Breadcrumb">
          {pathname !== '/dashboard' && <><Link to="/dashboard">Overview</Link> / </>}
          {detail && <><Link to="/reports">Audit reports</Link> / </>}
          <span aria-current="page">{title}</span>
        </nav>
        <form role="search" onSubmit={event => {
          event.preventDefault();
          if (query.trim()) navigate('/reports?q=' + encodeURIComponent(query.trim()));
        }}>
          <input type="search" value={query} aria-label="Search reports by filename or SHA-256 hash"
            placeholder="Filename or SHA-256 hash" onChange={event => setQuery(event.target.value)} />
          <button aria-label="Search reports"><Search fontSize="small" /></button>
        </form>
      </div>
      <div className="workspace">
        {mobile ? <Drawer key={pathname} open={open} onClose={() => setOpen(false)}>{navigation}</Drawer> : navigation}
        <div className="sheet">
          <Box component="main" id="content" tabIndex={-1} aria-label={title}>
            <React.Suspense fallback={<div className="section-loading" role="status">Loading {title}…</div>}>
              <Outlet />
            </React.Suspense>
          </Box>
          <Footer />
        </div>
      </div>
    </>
  );
}
