import { useLocation, useOutlet } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { TooltipProvider } from './ui/tooltip'

/**
 * The routed centre of a project in Board mode: the page of the current route,
 * cross-faded when the route changes. The terminal panel and the status bar are
 * hoisted to the app shell (a single instance shared with Mission mode).
 */
export function ProjectLayout() {
  const location = useLocation()
  const outlet = useOutlet()
  return (
    <TooltipProvider delayDuration={400}>
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* `relative`: what a page places inside, its words for screen readers above all, scrolls with it. Held from
              further up they stretch the document, and the wheel over a side bar pushes the whole app out of sight. */}
          <div data-testid="project-content" data-project-content className="relative flex-1 overflow-auto">
            <AnimatePresence initial={false}>
              <motion.div
                key={location.pathname}
                className="h-full"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
              >
                {outlet}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
