import { CopyIcon } from 'lucide-react'
import { copyText } from '@/components/copy-text'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { getRequestOrigin } from '@/lib/request-origin'

function Command({ children }: { children: string }) {
  return (
    <code className='bg-muted rounded px-1 py-0.5 text-xs wrap-anywhere'>
      {children}
    </code>
  )
}

/** The MCP URL and how to add it to each client. */
export function ConnectAgent() {
  const url = `${getRequestOrigin()}/mcp`
  return (
    <div className='flex flex-col gap-4'>
      <h3 className='font-medium'>Connect an agent</h3>
      <Field>
        <FieldLabel htmlFor='mcp-url'>MCP URL</FieldLabel>
        <InputGroup>
          <InputGroupInput id='mcp-url' readOnly value={url} />
          <InputGroupAddon align='inline-end'>
            <InputGroupButton
              aria-label='Copy MCP URL'
              onClick={() => copyText(url, 'MCP URL')}
              size='icon-xs'
              title='Copy MCP URL'
            >
              <CopyIcon aria-hidden />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <FieldDescription>
          Add it to your agent, then sign in and approve the access it asks for.
        </FieldDescription>
      </Field>
      <dl className='[&_dd]:text-muted-foreground flex flex-col gap-3 text-sm [&_dt]:font-medium'>
        <div>
          <dt>Claude</dt>
          <dd>
            Open the Connectors settings, choose Add custom connector, paste the
            URL and connect.
          </dd>
        </div>
        <div>
          <dt>ChatGPT</dt>
          <dd>
            Turn on Developer mode in the advanced settings for apps, create an
            app with the URL and OAuth, then connect it.
          </dd>
        </div>
        <div>
          <dt>Codex</dt>
          <dd>
            Run <Command>{`codex mcp add taste --url ${url}`}</Command>. If it
            does not ask you to sign in, run{' '}
            <Command>codex mcp login taste</Command>.
          </dd>
        </div>
      </dl>
    </div>
  )
}
