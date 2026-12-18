import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { currentChurch, currentSession } from './lib/church.js'

const ChurchContext = createContext(null)

/** The chosen church and the signed-in member, shared by every page. */
export function ChurchProvider({ children }) {
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(() => ({ church: currentChurch(), session: currentSession(), refresh }), [version, refresh])
  return <ChurchContext.Provider value={value}>{children}</ChurchContext.Provider>
}

export const useChurchState = () => useContext(ChurchContext)
