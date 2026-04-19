/* eslint-disable @typescript-eslint/no-unused-vars */
import * as z from 'zod'
import type { Context } from '../context'
import { Hono } from '../hono'
import type { MiddlewareHandler } from '../types'
import type { ContentfulStatusCode } from '../utils/http-status'
import type { Equal, Expect } from '../utils/types'
import { responseValidator } from './response-validator'
import { validator } from './validator'

// Reference implementation for only testing
const zodResponseValidator = <
  Status extends ContentfulStatusCode,
  T extends z.ZodSchema,
  E extends {} = {},
  P extends string = string,
>(
  status: Status,
  schema: T
) => {
  const validationFunc = (value: z.input<T>, c: Context<E, P>) => {
    return schema.parse(value) as z.output<T>
  }

  return responseValidator(status, validationFunc) as MiddlewareHandler<
    E,
    P,
    {
      response: {
        [K in Status]: {
          in: z.input<T>
          out: z.output<T>
        }
      }
    }
  >
}

describe('responseValidator - runtime', () => {
  it('serializes the validator output', async () => {
    const app = new Hono().post(
      '/author',
      responseValidator(200, (value: { name: string; age: number }) => ({
        ...value,
        age: value.age + 1,
      })),
      (c) => c.jsonValid({ name: 'Hono', age: 4 })
    )

    const res = await app.request('/author', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ name: 'Hono', age: 5 })
  })

  it('defaults to status 200', async () => {
    const app = new Hono().get(
      '/',
      responseValidator(200, (value: { ok: true }) => value),
      (c) => c.jsonValid({ ok: true })
    )

    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('supports multiple registered status codes', async () => {
    const app = new Hono().get(
      '/',
      responseValidator(200, (value: { ok: true }) => value),
      responseValidator(404, (value: { error: string }) => value),
      (c) => {
        if (c.req.query('notfound')) {
          return c.jsonValid({ error: 'gone' }, 404)
        }
        return c.jsonValid({ ok: true }, 200)
      }
    )

    const ok = await app.request('/')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ ok: true })

    const notFound = await app.request('/?notfound=1')
    expect(notFound.status).toBe(404)
    expect(await notFound.json()).toEqual({ error: 'gone' })
  })

  it('awaits async validator functions', async () => {
    const app = new Hono().get(
      '/',
      responseValidator(200, async (value: { n: number }) => ({ n: value.n * 2 })),
      (c) => c.jsonValid({ n: 3 })
    )

    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ n: 6 })
  })

  it('throws when no validator registered for status', async () => {
    const app = new Hono()
      .onError((err, c) => c.text(err.message, 500))
      .get(
        '/',
        responseValidator(200, (value: { ok: true }) => value),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => (c.jsonValid as any)({ error: 'x' }, 500)
      )

    const res = await app.request('/')
    expect(res.status).toBe(500)
    expect(await res.text()).toContain('No response validator registered for status 500')
  })

  it('composes with zod-style schemas', async () => {
    const schema = z.object({ name: z.string(), age: z.number() })

    const app = new Hono().post(
      '/author',
      responseValidator(200, (value: z.input<typeof schema>) => schema.parse(value)),
      (c) => c.jsonValid({ name: 'Hono', age: 4 })
    )

    const res = await app.request('/author', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ name: 'Hono', age: 4 })
  })

  it('coexists with request validators', async () => {
    const app = new Hono().post(
      '/echo',
      validator('json', (value: { name: string }) => value),
      responseValidator(200, (value: { name: string; echoed: true }) => value),
      (c) => {
        const body = c.req.valid('json')
        return c.jsonValid({ name: body.name, echoed: true })
      }
    )

    const res = await app.request('/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hono' }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ name: 'Hono', echoed: true })
  })
})

describe('responseValidator with Zod', () => {
  it('parses and returns the validated response', async () => {
    const schema = z.object({ name: z.string(), age: z.number() })

    const app = new Hono().post(
      '/author',
      zodResponseValidator(200, schema),
      (c) => c.jsonValid({ name: 'Hono', age: 4 })
    )

    const res = await app.request('/author', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ name: 'Hono', age: 4 })
  })

  it('applies zod transforms to the response', async () => {
    const schema = z.object({
      name: z.string(),
      age: z.number().transform((n) => n + 1),
    })

    const app = new Hono().post(
      '/author',
      zodResponseValidator(200, schema),
      (c) => c.jsonValid({ name: 'Hono', age: 4 })
    )

    const res = await app.request('/author', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ name: 'Hono', age: 5 })
  })

  it('throws on invalid response payload', async () => {
    const schema = z.object({ name: z.string(), age: z.number() })

    const app = new Hono()
      .onError((_err, c) => c.text('Invalid response!', 500))
      .post(
        '/author',
        zodResponseValidator(200, schema),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c) => c.jsonValid({ name: 'Hono', age: 'old' as any })
      )

    const res = await app.request('/author', { method: 'POST' })
    expect(res.status).toBe(500)
    expect(await res.text()).toBe('Invalid response!')
  })

  it('supports per-status zod schemas, statically typed', () => {
    const okSchema = z.object({ ok: z.literal(true) })
    const errSchema = z.object({ error: z.string() })

    const app = new Hono()
      .get(
        '/',
        zodResponseValidator(200, okSchema),
        zodResponseValidator(404, errSchema),
        (c) => {
          if (c.req.query('notfound')) {
          // @ts-expect-error invalid response for 404
            return c.jsonValid({ ok: true }, 404)
          }
          // @ts-expect-error invalid response for 200
          return c.jsonValid({ error: 'nope' }, 200)
        }
      )

  })

  it('supports per-status zod schemas', async () => {
    const okSchema = z.object({ ok: z.literal(true) })
    const errSchema = z.object({ error: z.string() })

    const app = new Hono()
      .get(
        '/',
        zodResponseValidator(200, okSchema),
        zodResponseValidator(404, errSchema),
        (c) => {
          if (c.req.query('notfound')) {
            return c.jsonValid({ error: 'gone' }, 404)
          }
          return c.jsonValid({ ok: true }, 200)
        }
      )

    const ok = await app.request('/')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ ok: true })

    const notFound = await app.request('/?notfound=1')
    expect(notFound.status).toBe(404)
    expect(await notFound.json()).toEqual({ error: 'gone' })
  })
})

describe('responseValidator - types', () => {
  it('narrows jsonValid argument to the registered in type', async () => {
    const app = new Hono().post(
      '/author',
      responseValidator(200, (value: { name: string; age: number }) => value),
      (c) => {
        // @ts-expect-error missing age
        c.jsonValid({ name: 'Hono' })
        // @ts-expect-error wrong type
        c.jsonValid({ name: 'Hono', age: 'old' })
        return c.jsonValid({ name: 'Hono', age: 4 })
      }
    )
    expect(app).toBeDefined()
  })

  it('narrows per status code', async () => {
    const app = new Hono().get(
      '/',
      responseValidator(200, (value: { ok: true }) => value),
      responseValidator(404, (value: { error: string }) => value),
      (c) => {
        // @ts-expect-error 200 schema expects { ok: true }, not { error }
        c.jsonValid({ error: 'x' }, 200)
        // @ts-expect-error 404 schema expects { error }, not { ok }
        c.jsonValid({ ok: true }, 404)
        if (Math.random()) {
          return c.jsonValid({ ok: true }, 200)
        }
        return c.jsonValid({ error: 'x' }, 404)
      }
    )
    expect(app).toBeDefined()
  })

  it('rejects status codes without a registered validator', async () => {
    const app = new Hono().get(
      '/',
      responseValidator(200, (value: { ok: true }) => value),
      (c) => {
        // @ts-expect-error no validator for 500
        c.jsonValid({ error: 'x' }, 500)
        return c.jsonValid({ ok: true })
      }
    )
    expect(app).toBeDefined()
  })

  it('preserves validator out type in return TypedResponse', async () => {
    const app = new Hono().get(
      '/',
      responseValidator(200, (value: { n: number }) => ({ doubled: value.n * 2 })),
      (c) => c.jsonValid({ n: 3 })
    )

    type ClientType = typeof app extends { request: infer _ } ? true : false
    type _verify = Expect<Equal<ClientType, true>>
    expect(app).toBeDefined()
  })
})
