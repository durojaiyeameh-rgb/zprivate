import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CreateStudioDto {
  @ApiProperty() @trim() @IsString() @Length(2, 80) name!: string;
  @ApiProperty({ example: 'lagos-nights' }) @trim() @Matches(/^[a-z0-9][a-z0-9-]{2,38}[a-z0-9]$/) slug!: string;
  @ApiProperty() @IsBoolean() acceptStudioAgreement!: boolean;
}
export class StudioBusinessDto {
  @ApiProperty() @trim() @IsString() @Length(2, 120) registeredName!: string;
  @ApiProperty({ description: 'CAC registration number' }) @trim() @IsString() @Length(4, 30) registrationNumber!: string;
}
export class InviteCreatorDto {
  @ApiProperty() @trim() @IsString() @Length(3, 30) creatorUsername!: string;
  @ApiProperty({ description: "Studio's share of the creator's net revenue, in basis points." }) @IsInt() @Min(0) @Max(10_000) studioShareBps!: number;
}
export class RespondInvitationDto {
  @ApiProperty() @IsBoolean() accept!: boolean;
  @ApiPropertyOptional({ type: [String], description: 'What the studio may do on your behalf. Subset of the grantable list.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) grantedPermissions?: string[];
}
