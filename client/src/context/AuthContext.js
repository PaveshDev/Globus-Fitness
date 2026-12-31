import { createContext, useContext } from 'react'

export const AuthContext = createContext(null)
export const useAuth = () => useContext(AuthContext)

export const accountPath = user => ['ADMIN', 'WALK_IN'].includes(user?.role) ? '/admin' : '/member'
