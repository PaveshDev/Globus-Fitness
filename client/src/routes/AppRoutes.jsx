import { Navigate, Route, Routes, useLocation } from 'react-router'
import PublicLayout from '../layouts/PublicLayout.jsx'
import Home from '../pages/public/Home.jsx'
import Login from '../pages/auth/Login.jsx'
import Register from '../pages/auth/Register.jsx'
import { ForgotPassword, EditProfile } from '../pages/auth/AccountSettings.jsx'
import ClubIntro from '../components/common/ClubIntro.jsx'
import { accountPath, useAuth } from '../context/AuthContext.js'
import MemberLayout from '../layouts/MemberLayout.jsx'
import MemberDashboard from '../pages/member/MemberDashboard.jsx'
import PaymentHistory from '../pages/member/PaymentHistory.jsx'
import AdminDashboard from '../pages/admin/AdminDashboard.jsx'

function Welcome() {
  const { user, loading } = useAuth()
  const { state } = useLocation()
  if (loading) return <p role="status">Loading your account…</p>
  if (!user) return <Navigate to="/login" replace />
  if (!state?.registered || user.role !== 'MEMBER') return <Navigate to={accountPath(user)} replace />
  return <ClubIntro mode="welcome" name={user.name} />
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<Home />} />
        <Route path="login" element={<Login />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="register" element={<Register />} />
        <Route path="member" element={<MemberLayout />}>
          <Route index element={<MemberDashboard />} />
          <Route path="edit" element={<EditProfile />} />
          <Route path="payments" element={<PaymentHistory />} />
        </Route>
        <Route path="admin" element={<MemberLayout admin />}><Route index element={<AdminDashboard />} /></Route>
      </Route>
      <Route path="/welcome" element={<Welcome />} />
      <Route path="*" element={<ClubIntro mode="missing" />} />
    </Routes>
  )
}
