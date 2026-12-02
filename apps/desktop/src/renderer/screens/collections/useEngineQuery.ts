// A read of the engine that no store keeps (versions.list, watch.check): read when the screen opens,
// read again on the events given, the last value kept while it is read again or after a failure.
import { type IpcCommandName, type IpcEventName, type IpcPayload, type IpcResult } from '@mas/contracts/ipc'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppState } from '../../state/appStateContext.ts'
import { failed, idle, loaded, loading, type Loadable } from '../../state/store.ts'

export interface EngineQuery<T> extends Loadable<T> {
  readonly reload: () => void
}

export function useEngineQuery<C extends IpcCommandName>(
  command: C,
  payload: IpcPayload<C>,
  refreshOn: readonly IpcEventName[] = [],
): EngineQuery<IpcResult<C>> {
  const { client } = useAppState()
  // Read from the first render on: the state starts as loading, and only the answer sets it.
  const [state, setState] = useState<Loadable<IpcResult<C>>>(() => loading(idle()))
  const generation = useRef(0)
  const payloadKey = JSON.stringify(payload)
  const eventsKey = refreshOn.join(' ')

  const read = useCallback(() => {
    generation.current += 1
    const mine = generation.current
    void client.call(command, JSON.parse(payloadKey) as IpcPayload<C>).then((outcome) => {
      if (mine !== generation.current) return
      setState((previous) => (outcome.ok ? loaded(outcome.value) : failed(previous, outcome.error)))
    })
  }, [client, command, payloadKey])

  const load = useCallback(() => {
    setState((previous) => loading(previous))
    read()
  }, [read])

  useEffect(() => {
    read()
    const offs = eventsKey === '' ? [] : eventsKey.split(' ').map((event) => client.on(event as IpcEventName, load))
    return () => {
      generation.current += 1
      for (const off of offs) off()
    }
  }, [client, read, load, eventsKey])

  return { ...state, reload: load }
}
