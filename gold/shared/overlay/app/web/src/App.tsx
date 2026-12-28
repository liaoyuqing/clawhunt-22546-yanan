import VisitorApp from './VisitorApp';
import StaffApp from './StaffApp';

export default function App() {
  const isStaff = typeof window !== 'undefined' && window.location.pathname.startsWith('/staff');
  return isStaff ? <StaffApp /> : <VisitorApp />;
}
