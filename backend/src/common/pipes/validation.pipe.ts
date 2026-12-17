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
  async transform(value: any, { metatype }: ArgumentMetadata) {
    if (!metatype || !this.toValidate(metatype)) {
      return value;
    }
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
