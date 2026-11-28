import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export const TYPES = ['PHOTO', 'GALLERY', 'VIDEO', 'AUDIO', 'TEXT'] as const;
export const CLASSES = ['GENERAL', 'SUGGESTIVE', 'SENSUAL', 'EXPLICIT'] as const;

export class CreateContentDto {
  @ApiProperty({ enum: TYPES }) @IsIn(TYPES as unknown as string[]) type!: (typeof TYPES)[number];
  @ApiProperty() @trim() @IsString() @Length(1, 120) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) body?: string;
  @ApiProperty({ enum: CLASSES }) @IsIn(CLASSES as unknown as string[]) classification!: (typeof CLASSES)[number];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @MaxLength(24, { each: true }) tags?: string[];
}
export class UpdateContentDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @Length(1, 120) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) body?: string;
  @ApiPropertyOptional({ enum: CLASSES }) @IsOptional() @IsIn(CLASSES as unknown as string[]) classification?: (typeof CLASSES)[number];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) tags?: string[];
}
class RuleDto {
  @ApiProperty({ enum: ['PUBLIC_PREVIEW', 'FOLLOWERS', 'TIER', 'PURCHASE'] }) @IsIn(['PUBLIC_PREVIEW', 'FOLLOWERS', 'TIER', 'PURCHASE']) kind!: 'PUBLIC_PREVIEW' | 'FOLLOWERS' | 'TIER' | 'PURCHASE';
  @ApiPropertyOptional() @IsOptional() @IsUUID() tierId?: string;
}
export class AccessDto {
  @ApiProperty({ type: [RuleDto] }) @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => RuleDto) rules!: RuleDto[];
  @ApiPropertyOptional({ description: 'Price in kobo for a PURCHASE rule. Minimum ₦100 (10,000 kobo).' }) @IsOptional() @IsInt() @Min(10_000) @Max(1_000_000_000) priceKobo?: number;
}
export class RightsDto {
  @ApiProperty() @IsBoolean() ownsRights!: boolean;
  @ApiProperty({ description: 'Everyone shown is a verified adult and has consented to recording and publication.' }) @IsBoolean() allParticipantsAdultAndConsented!: boolean;
}
export class DecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT', 'REQUEST_CHANGES'] }) @IsIn(['APPROVE', 'REJECT', 'REQUEST_CHANGES']) decision!: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES';
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) reason?: string;
}
export class TakedownDto { @ApiProperty() @trim() @IsString() @Length(10, 500) reason!: string; }
export class StartUploadDto {
  @ApiProperty() @IsString() @MaxLength(40) mimeType!: string;
  @ApiProperty() @IsInt() @Min(1) sizeBytes!: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contentId?: string;
}
