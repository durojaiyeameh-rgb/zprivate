import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class StartApplicationDto {
  @ApiProperty({ description: 'Accepts the Creator Agreement (current published version).' }) @IsBoolean() acceptCreatorAgreement!: boolean;
  @ApiProperty({ description: 'Declares the creator and every person appearing in their content is 18+.' }) @IsBoolean() confirmAllParticipantsAdult!: boolean;
}
export class UpsertProfileDto {
  @ApiProperty({ example: 'ada_o' }) @trim() @IsString() @Length(3, 30) username!: string;
  @ApiProperty() @trim() @IsString() @Length(2, 60) displayName!: string;
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) bio?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @MaxLength(24, { each: true }) tags?: string[];
}
export class UsernameQueryDto { @ApiProperty() @IsString() @MaxLength(40) username!: string; }
export class ReviewApplicationDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @trim() @IsString() @MaxLength(500) note?: string;
}
