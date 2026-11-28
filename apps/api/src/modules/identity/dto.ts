import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class SubmitIdentityDto {
  @ApiProperty() @trim() @IsString() @Length(3, 120) legalName!: string;
  @ApiProperty({ example: '1990-04-23' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) dateOfBirth!: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(300) address?: string;
  @ApiPropertyOptional({ example: 'NIN' }) @IsOptional() @trim() @IsString() @MaxLength(40) idDocumentType?: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @Length(4, 40) idDocumentNumber?: string;
}
export class ReviewDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) reason?: string;
}
export class ReadIdentityDto { @ApiProperty() @trim() @IsString() @Length(10, 500) reason!: string; }
