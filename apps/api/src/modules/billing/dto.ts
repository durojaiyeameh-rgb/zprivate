import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export const MIN_TIER_PRICE_KOBO = 50_000; // ₦500
export const MAX_TIER_PRICE_KOBO = 100_000_000; // ₦1,000,000

export class TierDto {
  @ApiProperty() @trim() @IsString() @Length(2, 40) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @MaxLength(100, { each: true }) benefits?: string[];
  @ApiProperty({ description: 'Higher rank includes everything in lower ranks.' }) @IsInt() @Min(1) @Max(10) rank!: number;
  @ApiProperty({ description: 'Kobo. ₦500–₦1,000,000.' }) @IsInt() @Min(MIN_TIER_PRICE_KOBO) @Max(MAX_TIER_PRICE_KOBO) monthlyPriceKobo!: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(MIN_TIER_PRICE_KOBO) @Max(MAX_TIER_PRICE_KOBO * 12) annualPriceKobo?: number;
}
export class UpdateTierDto {
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @Length(2, 40) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @MaxLength(100, { each: true }) benefits?: string[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10) rank?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(MIN_TIER_PRICE_KOBO) @Max(MAX_TIER_PRICE_KOBO) monthlyPriceKobo?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(MIN_TIER_PRICE_KOBO) @Max(MAX_TIER_PRICE_KOBO * 12) annualPriceKobo?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class SubscribeDto {
  @ApiProperty() @IsUUID() tierId!: string;
  @ApiProperty({ enum: ['MONTHLY', 'ANNUAL'] }) @IsIn(['MONTHLY', 'ANNUAL']) interval!: 'MONTHLY' | 'ANNUAL';
}
export class PurchaseDto { @ApiProperty() @IsUUID() contentId!: string; }
export class ConfirmPaymentDto {
  @ApiProperty({ description: 'The bank’s own transaction reference for the credit.' }) @trim() @IsString() @Length(6, 64) bankReference!: string;
  @ApiProperty({ description: 'Amount actually received, in kobo. Must equal the amount due exactly.' }) @IsInt() @Min(1) receivedKobo!: number;
}
export class RejectDto { @ApiProperty() @trim() @IsString() @Length(5, 300) reason!: string; }
export class RefundDto {
  @ApiProperty() @IsInt() @Min(1) amountKobo!: number;
  @ApiProperty() @trim() @IsString() @Length(5, 300) reason!: string;
  @ApiProperty({ description: 'Reference of the outbound bank transfer that returned the money.' }) @trim() @IsString() @Length(6, 64) bankReference!: string;
}
export class DestinationDto {
  @ApiProperty() @Matches(/^\d{3,6}$/) bankCode!: string;
  @ApiProperty() @Matches(/^\d{10}$/, { message: 'Account number must be 10 digits.' }) accountNumber!: string;
  @ApiProperty() @trim() @IsString() @Length(2, 80) accountName!: string;
}
export class VerifyDestinationDto {
  @ApiProperty({ description: 'Finance confirms the bank name-enquiry matches the account holder.' }) @IsBoolean() accountNameConfirmed!: boolean;
}
export class PayoutRequestDto {
  @ApiProperty() @IsUUID() destinationId!: string;
  @ApiProperty() @IsInt() @Min(1) amountKobo!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(16, 64) idempotencyKey?: string;
}
export class PayoutPaidDto { @ApiProperty() @trim() @IsString() @Length(6, 64) bankReference!: string; }
export class ReasonDto { @ApiProperty() @trim() @IsString() @Length(5, 300) reason!: string; }
