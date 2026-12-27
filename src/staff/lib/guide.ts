import { createContext, useContext } from 'react';

/** Lets any page open the reviewer's guide. Null outside a test workspace. */
export const GuideContext = createContext<(() => void) | null>(null);
export const useGuide = () => useContext(GuideContext);
