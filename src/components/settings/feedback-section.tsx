import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'
import { projectLinks } from '@/lib/project'

function ProjectLink({ children, href }: { children: string; href: string }) {
  return (
    <a
      className={cn(buttonVariants({ variant: 'outline' }))}
      href={href}
      rel='noopener noreferrer'
      target='_blank'
    >
      {children}
    </a>
  )
}

/** How to reach the Taste project, the same on every install. */
export function FeedbackSection() {
  return (
    <section
      aria-labelledby='settings-feedback'
      className='flex flex-col gap-4'
    >
      <div className='flex flex-col gap-1'>
        <h2 className='font-heading text-lg font-medium' id='settings-feedback'>
          Feedback
        </h2>
        <p className='text-muted-foreground text-sm'>
          Tell the Taste project what went wrong or what you would like. Not on
          GitHub? Send a direct message on X.
        </p>
      </div>
      <div className='flex flex-wrap gap-2'>
        <ProjectLink href={projectLinks.github}>Report on GitHub</ProjectLink>
        <ProjectLink href={projectLinks.x}>Message on X</ProjectLink>
      </div>
    </section>
  )
}
