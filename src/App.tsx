import { useState } from 'react';
import { LoginScreen } from './components/LoginScreen';
import { ParentDashboard } from './components/ParentDashboard';

export default function App() {
  const [isSignedIn, setIsSignedIn] = useState(false);

  return isSignedIn
    ? <ParentDashboard onLogout={() => setIsSignedIn(false)} />
    : <LoginScreen onLogin={() => setIsSignedIn(true)} />;
}
