import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

interface UserContextType {
  name: string
  setName: (name: string) => void
}

const UserContext = createContext<UserContextType>({ name: '', setName: () => {} })

export function UserProvider({ children }: { children: ReactNode }) {
  const [name, setNameState] = useState<string>(
    () => localStorage.getItem('connect_user_name') ?? ''
  )

  const setName = useCallback((n: string) => {
    const trimmed = n.trim()
    localStorage.setItem('connect_user_name', trimmed)
    setNameState(trimmed)
  }, [])

  const value = useMemo(() => ({ name, setName }), [name, setName])

  return (
    <UserContext.Provider value={value}>
      {children}
    </UserContext.Provider>
  )
}

export const useUser = () => useContext(UserContext)
