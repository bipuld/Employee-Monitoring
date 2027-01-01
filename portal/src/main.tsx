import '@fontsource-variable/onest'
import '@fontsource/mukta/devanagari-400.css'
import '@fontsource/mukta/devanagari-700.css'
import './style.css'

import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom'

import { Shell } from './components/Shell'
import { useSession } from './lib/api'
import { useBrand } from './lib/brand'
import { cache } from './lib/queries'
import { GetApp, Forgot, Iphone, Join, Login, Register, Welcome } from './pages/Enter'
import { Ask } from './pages/Ask'
import { Calendar } from './pages/Calendar'
import { Desks } from './pages/Desks'
import { Mail } from './pages/Mail'
import { Messages } from './pages/Messages'
import { Notices } from './pages/Notices'
import { Overview } from './pages/Overview'
import { Settings } from './pages/Settings'
import { Tasks } from './pages/Tasks'
import { Team } from './pages/Team'
import { Today } from './pages/Today'
import { Week } from './pages/Week'

const OneTask = () => <Navigate to={`/tasks?task=${useParams().id}`} replace />

// Clear cached data when the user changes.
useSession.subscribe((s, old) => s.user?.id !== old.user?.id && cache.clear())

function App() {
  useBrand()
  const user = useSession((s) => s.user)
  if (!user)
    return (
      <Routes>
        <Route path="/register" element={<Register />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="/join" element={<Join />} />
        <Route path="/iphone" element={<Iphone />} /><Route path="/get" element={<GetApp />} />
        <Route path="*" element={<Login />} />
      </Routes>
    )
  return (
    <Routes>
      <Route path="/join" element={<Join />} />
      <Route path="/iphone" element={<Iphone />} /><Route path="/get" element={<GetApp />} />
      <Route path="/welcome" element={<Welcome />} />
      <Route element={<Shell key={user.id} />}>
        <Route path="/" element={user.manages ? <Overview /> : <Today />} />
        <Route path="/today" element={<Today />} />
        <Route path="/week" element={<Week />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/tasks/:id" element={<OneTask />} />
        <Route path="/desks/:desk?" element={<Desks />} />
        <Route path="/messages/:key?" element={<Messages />} />
        <Route path="/mail" element={<Mail />} />
        <Route path="/team" element={<Team />} />
        <Route path="/notices" element={<Notices />} />
        <Route path="/ask" element={<Ask />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={cache}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
