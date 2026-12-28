import { createContext, useContext } from 'react'

export const AuthContext = createContext(null)
export const useAuth = () => useContext(AuthContext)

export const accountPath = user => user?.role === 'ADMIN' ? '/admin' : '/member'
