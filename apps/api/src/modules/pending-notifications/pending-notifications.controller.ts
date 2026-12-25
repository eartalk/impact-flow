import { Body, Controller, Get, Patch, Post, Query } from '@nestjs/common';
import { PendingNotificationsService } from './pending-notifications.service';
import { UpdatePendingNotificationDto } from './dto/update-pending-notification.dto';
import { ListNotificationDeliveryLogsDto } from './dto/list-notification-delivery-logs.dto';
import { AdminOnly } from '../auth/auth.decorators';

@AdminOnly()
@Controller('pending-notification-config')
export class PendingNotificationsController {
  constructor(private readonly notifications: PendingNotificationsService) {}

  @Get()
  getConfig() {
    return this.notifications.getConfig();
  }

  @Get('logs')
  listLogs(@Query() query: ListNotificationDeliveryLogsDto) {
    return this.notifications.listDeliveries(query);
  }

  @Patch()
  updateConfig(@Body() input: UpdatePendingNotificationDto) {
    return this.notifications.updateConfig(input);
  }

  @Post('test')
  test() {
    return this.notifications.test();
  }
}
