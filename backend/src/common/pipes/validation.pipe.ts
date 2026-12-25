import {
  PipeTransform,
  Injectable,
  ArgumentMetadata,
  BadRequestException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

@Injectable()
export class ValidationPipe implements PipeTransform<any> {
  async transform(input: any, { metatype }: ArgumentMetadata) {
    if (!metatype || !this.toValidate(metatype)) {
      return input;
    }
    // A request without a body is validated like an empty object (400, not 500).
    const value = input ?? {};
    const object = plainToInstance(metatype, value);
    const errors = await validate(object);
    if (errors.length > 0) {
      const messages = errors.map((e) => Object.values(e.constraints ?? {}));
      throw new BadRequestException({ success: false, message: messages });
    }
    return value;
  }

  private toValidate(metatype: Function): boolean {
    const types = [
      String,
      Boolean,
      Number,
      Array,
      Object,
    ] as unknown as Function[];
    return !types.includes(metatype);
  }
}
