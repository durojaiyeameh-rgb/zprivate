import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsNotEmpty, IsString, Length, MaxLength } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class RegisterDto {
  @ApiProperty() @trim() @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty({ minLength: 10, maxLength: 128 }) @IsString() @MaxLength(128) password!: string;
  @ApiProperty() @trim() @IsString() @Length(2, 60) displayName!: string;
  @ApiProperty({ description: 'Confirms the person is 18 or older.' }) @IsBoolean() ageConfirmed!: boolean;
  @ApiProperty() @IsBoolean() acceptTerms!: boolean;
}
export class EmailDto { @ApiProperty() @trim() @IsEmail() @MaxLength(254) email!: string; }
export class TokenDto { @ApiProperty() @IsString() @Length(20, 200) token!: string; }
export class LoginDto {
  @ApiProperty() @trim() @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(128) password!: string;
}
export class ResetPasswordDto {
  @ApiProperty() @IsString() @Length(20, 200) token!: string;
  @ApiProperty() @IsString() @MaxLength(128) password!: string;
}
export class ChangePasswordDto {
  @ApiProperty() @IsString() @MaxLength(128) currentPassword!: string;
  @ApiProperty() @IsString() @MaxLength(128) newPassword!: string;
}
export class CodeDto { @ApiProperty() @IsString() @Length(6, 20) code!: string; }
export class DisableMfaDto {
  @ApiProperty() @IsString() @MaxLength(128) password!: string;
  @ApiProperty() @IsString() @Length(6, 12) code!: string;
}
export class PhoneDto { @ApiProperty({ example: '+2348012345678' }) @trim() @IsString() @Length(8, 16) phone!: string; }
