import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { CreatorsController } from './creators.controller';
import { CreatorsService } from './creators.service';

@Module({ imports: [IdentityModule], controllers: [CreatorsController], providers: [CreatorsService], exports: [CreatorsService] })
export class CreatorsModule {}
