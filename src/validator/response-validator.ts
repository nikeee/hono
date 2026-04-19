import type { Context } from '../context'
import type { Env, MiddlewareHandler } from '../types'
import type { ContentfulStatusCode } from '../utils/http-status'

export type ResponseValidationFunction<
  InputType,
  OutputType,
  E extends Env = {},
  P extends string = string,
> = (value: InputType, c: Context<E, P>) => OutputType | Promise<OutputType>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InferResponseValidatorInput<VF> = VF extends (value: infer V, c: any) => any ? V : never

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InferResponseValidatorOutput<VF> = VF extends (value: any, c: any) => infer R
  ? R extends Promise<infer PR>
    ? PR
    : R
  : never

export const responseValidator = <
  Status extends ContentfulStatusCode,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  VF extends (value: any, c: Context<any, any>) => any,
  P extends string = string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  E extends Env = any,
>(
  status: Status,
  validationFunc: VF
): MiddlewareHandler<
  E,
  P,
  {
    response: {
      [K in Status]: {
        in: InferResponseValidatorInput<VF>
        out: InferResponseValidatorOutput<VF>
      }
    }
  }
> => {
  return async (c, next) => {
    c.setResponseValidator(
      status,
      validationFunc as (value: unknown, c: Context) => unknown | Promise<unknown>
    )
    await next()
  }
}
